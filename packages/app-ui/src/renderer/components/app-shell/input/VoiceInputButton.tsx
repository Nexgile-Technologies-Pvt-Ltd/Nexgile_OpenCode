/**
 * The composer's voice input, as Claude's: a mic beside Send with a menu (the chevron) for the
 * microphone. Press and hold the mic, speak (English) and let go: the words go into the box. A
 * click starts a dictation instead, finished with the check (or Enter); X or Esc drops the
 * recording. The connection transcribes when it can, else Whisper on this computer does.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ChevronDown, Mic, X } from 'lucide-react'
import { budgetEndLine } from '@nexgile/shared/budgets'
import { Spinner, Tooltip, TooltipContent, TooltipTrigger } from '@nexgile/ui'
import { hostNow } from '@nexgile/ui/host-clock'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { toastWithUndo } from '@/lib/undo-toast'
import * as storage from '@/lib/local-storage'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem } from '@/components/ui/dropdown-menu'
import { StyledDropdownMenuContent } from '@/components/ui/styled-dropdown'
import { useHostCapabilities, useMemberId } from '@/host'
import { useVoiceDictation, type VoiceSettings } from './useVoiceDictation'

const DEFAULT_SETTINGS: VoiceSettings = { deviceId: '' }

function readSettings(): VoiceSettings {
  const saved = storage.get<Partial<VoiceSettings>>(storage.KEYS.voiceInput, {})
  return { deviceId: typeof saved.deviceId === 'string' ? saved.deviceId : '' }
}

function formatElapsed(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

/**
 * A press held this long records until it is let go (push-to-talk); a shorter one is a click,
 * which keeps recording until the check. The Coding Agent's hold threshold.
 */
export const HOLD_TO_RECORD_MS = 400

const CHIP = 'flex h-7 items-center justify-center rounded-full text-secondary transition-colors hover:bg-fill-hover hover:text-foreground disabled:pointer-events-none disabled:text-disabled focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus'

export function VoiceInputButton({ onText, disabled, isFocusedPanel = true, sessionId }: {
  /** The transcript, to put into the box; also after this mic is gone (its chat was left while the words were transcribed). */
  onText: (text: string) => void
  disabled?: boolean
  /** Enter/Esc act only on the focused panel's composer. */
  isFocusedPanel?: boolean
  /** The chat whose message box gets the focus back when the menu closes. */
  sessionId?: string | null
}) {
  const { t, i18n } = useTranslation()
  const memberId = useMemberId()
  const [settings, setSettings] = React.useState<VoiceSettings>(() => ({ ...DEFAULT_SETTINGS, ...readSettings() }))
  const update = (change: Partial<VoiceSettings>) => {
    setSettings(current => {
      const next = { ...current, ...change }
      storage.set(storage.KEYS.voiceInput, next)
      return next
    })
  }

  const { localSpeechModel } = useHostCapabilities()
  const dictation = useVoiceDictation({
    settings,
    onText,
    // A failure is said where the user looks: a toast, and the mic's tooltip until the next try
    onError: (text, again) => toast.error(t('voice.failed'), {
      description: text,
      id: 'voice-input-error',
      action: again ? { label: t('common.retry'), onClick: again } : undefined,
    }),
    // Esc may have been meant for something else: what was said comes back with Undo
    onDropped: giveBack => toastWithUndo(t('voice.dropped'), giveBack, { id: 'voice-input-dropped' }),
    localModel: localSpeechModel,
    sessionId,
    describeError: (key, values) => t(key, values),
    describeBudgetEnd: end => budgetEndLine(end, { say: (key, values) => t(key, values), language: i18n.language, isOwn: memberId !== undefined && end.person === memberId, now: new Date(hostNow()) }),
  })
  const { state } = dictation
  const busy = state !== 'idle'

  // Press and hold: the press starts recording at once (so the first word is heard); letting go
  // after HOLD_TO_RECORD_MS transcribes. The mic gives way to the recording bar meanwhile, so the
  // release is caught on the window.
  const { start, letGo, clearError } = dictation
  const releaseRef = React.useRef<(() => void) | null>(null)
  const onMicPointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || disabled || busy) return
    const pressedAt = Date.now()
    clearError()
    start()
    const release = () => {
      window.removeEventListener('pointerup', release, true)
      window.removeEventListener('pointercancel', release, true)
      releaseRef.current = null
      if (Date.now() - pressedAt >= HOLD_TO_RECORD_MS) letGo()
    }
    releaseRef.current?.()
    releaseRef.current = release
    window.addEventListener('pointerup', release, true)
    window.addEventListener('pointercancel', release, true)
  }
  React.useEffect(() => () => {
    const release = releaseRef.current
    if (release) {
      window.removeEventListener('pointerup', release, true)
      window.removeEventListener('pointercancel', release, true)
    }
  }, [])

  // While recording, Enter finishes and Esc drops it, wherever focus is in this window
  React.useEffect(() => {
    if (state !== 'recording' && state !== 'starting') return
    if (!isFocusedPanel) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        dictation.cancel()
      } else if (event.key === 'Enter' && !event.shiftKey && state === 'recording') {
        event.preventDefault()
        event.stopPropagation()
        dictation.stop()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [state, isFocusedPanel, dictation])

  // The menu's list: microphones (named once the app may use one)
  const [menuOpen, setMenuOpen] = React.useState(false)
  const [devices, setDevices] = React.useState<MediaDeviceInfo[]>([])
  React.useEffect(() => {
    if (!menuOpen) return
    let cancelled = false
    navigator.mediaDevices?.enumerateDevices?.()
      .then(list => { if (!cancelled) setDevices(list.filter(d => d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications')) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [menuOpen])

  if (state === 'recording' || state === 'starting') {
    // Recording: a pill with the level, the time, Cancel and Done (Claude's dictation bar)
    const bars = [0.55, 0.85, 1, 0.75, 0.5]
    return (
      <div
        className="flex h-7 shrink-0 items-center gap-1 rounded-full bg-fill-hover pr-0.5 pl-2.5"
        role="group"
        aria-label={t('voice.recording')}
        data-testid="voice-recording"
      >
        <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-destructive" aria-hidden="true" />
        <span className="flex h-3.5 items-center gap-[2px]" aria-hidden="true" data-testid="voice-level" data-level={dictation.level.toFixed(2)}>
          {bars.map((weight, i) => (
            <span
              key={i}
              className="w-[2px] rounded-full bg-foreground/70 transition-[height] duration-75"
              style={{ height: `${Math.round(3 + 11 * Math.min(1, dictation.level * weight))}px` }}
            />
          ))}
        </span>
        <span className="min-w-[2.25rem] text-center text-label-sm tabular-nums text-secondary" data-testid="voice-elapsed">
          {state === 'starting' ? '…' : formatElapsed(dictation.elapsed)}
        </span>
        <Tooltip>
          <TooltipTrigger asChild>
            <button type="button" className={cn(CHIP, 'size-6')} onClick={dictation.cancel} aria-label={t('voice.cancel')}>
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </TooltipTrigger>
          <TooltipContent>{t('voice.cancelHint')}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className={cn(CHIP, 'size-6 bg-foreground text-background hover:bg-foreground/85 hover:text-background')}
              onClick={dictation.stop}
              disabled={state !== 'recording'}
              aria-label={t('voice.done')}
            >
              <Check className="size-3.5" aria-hidden="true" />
            </button>
          </TooltipTrigger>
          <TooltipContent>{t('voice.doneHint')}</TooltipContent>
        </Tooltip>
      </div>
    )
  }

  return (
    <div className="relative flex shrink-0 items-center" data-testid="voice-input" data-voice={state}>
      {state === 'transcribing' ? (
        <span className={cn(CHIP, 'gap-1.5 px-2 text-label-sm')} role="status" data-testid="voice-transcribing">
          <Spinner className="size-3.5" />
          {dictation.progress !== null && dictation.progress < 1
            ? t('voice.downloadingModel', { percent: Math.floor(dictation.progress * 100) })
            : t('voice.transcribing')}
        </span>
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className={cn(CHIP, 'w-7', dictation.error && 'text-destructive hover:text-destructive')}
              onPointerDown={onMicPointerDown}
              // A pointer press already started; Enter or Space (detail 0) starts a dictation
              onClick={event => { if (event.detail === 0) { clearError(); start() } }}
              disabled={disabled || busy}
              aria-label={t('voice.dictate')}
              data-testid="voice-mic"
            >
              <Mic className="size-4" aria-hidden="true" />
            </button>
          </TooltipTrigger>
          <TooltipContent>{dictation.error ?? t('voice.pressAndHold')}</TooltipContent>
        </Tooltip>
      )}
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            // Two pixels with letters of any size: with larger ones it lay over the microphone
            // Not on a phone: it has one microphone, or its system chooses, and the row below the text has no room for both
            className={cn(CHIP, 'w-6 -ml-[2px] in-data-compact:pointer-coarse:hidden')}
            disabled={disabled || busy}
            aria-label={t('voice.options')}
            data-testid="voice-options"
          >
            <ChevronDown className="size-3" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <StyledDropdownMenuContent
          side="top"
          align="end"
          sideOffset={8}
          className="max-w-[300px] min-w-[240px]"
          // Back to the message box, as the composer's other menus do: focus handed back to the
          // chevron would draw its keyboard focus ring after a mouse click
          onCloseAutoFocus={event => {
            event.preventDefault()
            window.dispatchEvent(new CustomEvent('craft:focus-input', { detail: sessionId ? { sessionId } : {} }))
          }}
        >
          <DropdownMenuLabel className="px-2 py-1 text-label-sm font-medium text-tertiary">{t('voice.microphone')}</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={settings.deviceId} onValueChange={deviceId => update({ deviceId })}>
            <DropdownMenuRadioItem value="" className="text-label">{t('voice.microphoneDefault')}</DropdownMenuRadioItem>
            {devices.map((device, index) => (
              <DropdownMenuRadioItem key={device.deviceId} value={device.deviceId} className="text-label">
                <span className="truncate">{device.label || t('voice.microphoneNumbered', { number: index + 1 })}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </StyledDropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
