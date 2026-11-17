/**
 * The composer's voice input, as Claude's: a mic beside Send with a menu (the chevron) for the
 * microphone, the spoken language and the connection that transcribes. Click the mic, speak,
 * click the check (or press Enter) and the words go into the box; X or Esc drops the recording.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ChevronDown, Mic, X } from 'lucide-react'
import { Spinner, Tooltip, TooltipContent, TooltipTrigger } from '@nexgile/ui'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import * as storage from '@/lib/local-storage'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem } from '@/components/ui/dropdown-menu'
import { StyledDropdownMenuContent, StyledDropdownMenuSeparator } from '@/components/ui/styled-dropdown'
import { useVoiceDictation, type VoiceSettings } from './useVoiceDictation'

/** Languages offered for dictation (ISO-639-1), after Auto-detect. Names are each language's own. */
export const VOICE_LANGUAGES: Array<{ code: string; name: string }> = [
  { code: 'en', name: 'English' },
  { code: 'hi', name: 'हिन्दी' },
  { code: 'te', name: 'తెలుగు' },
  { code: 'ta', name: 'தமிழ்' },
  { code: 'ur', name: 'اردو' },
  { code: 'ar', name: 'العربية' },
  { code: 'es', name: 'Español' },
  { code: 'fr', name: 'Français' },
  { code: 'de', name: 'Deutsch' },
  { code: 'pt', name: 'Português' },
  { code: 'it', name: 'Italiano' },
  { code: 'nl', name: 'Nederlands' },
  { code: 'pl', name: 'Polski' },
  { code: 'hu', name: 'Magyar' },
  { code: 'ru', name: 'Русский' },
  { code: 'tr', name: 'Türkçe' },
  { code: 'ja', name: '日本語' },
  { code: 'ko', name: '한국어' },
  { code: 'zh', name: '中文' },
]

const DEFAULT_SETTINGS: VoiceSettings = { deviceId: '', language: 'auto', engine: '' }

function readSettings(): VoiceSettings {
  const saved = storage.get<Partial<VoiceSettings>>(storage.KEYS.voiceInput, {})
  return {
    deviceId: typeof saved.deviceId === 'string' ? saved.deviceId : '',
    language: typeof saved.language === 'string' && saved.language ? saved.language : 'auto',
    engine: typeof saved.engine === 'string' ? saved.engine : '',
  }
}

function formatElapsed(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

const CHIP = 'flex h-7 items-center justify-center rounded-full text-secondary transition-colors hover:bg-fill-hover hover:text-foreground disabled:pointer-events-none disabled:text-disabled focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus'

export function VoiceInputButton({ onText, disabled, isFocusedPanel = true }: {
  /** The transcript, to put into the box. */
  onText: (text: string) => void
  disabled?: boolean
  /** Enter/Esc act only on the focused panel's composer. */
  isFocusedPanel?: boolean
}) {
  const { t } = useTranslation()
  const [settings, setSettings] = React.useState<VoiceSettings>(() => ({ ...DEFAULT_SETTINGS, ...readSettings() }))
  const update = (change: Partial<VoiceSettings>) => {
    setSettings(current => {
      const next = { ...current, ...change }
      storage.set(storage.KEYS.voiceInput, next)
      return next
    })
  }

  const dictation = useVoiceDictation({
    settings,
    onText,
    describeError: (key, values) => t(key, values),
  })
  const { state } = dictation
  const busy = state !== 'idle'

  // A failure is said where the user looks: a toast, and the mic's tooltip until the next try
  React.useEffect(() => {
    if (dictation.error) toast.error(t('voice.failed'), { description: dictation.error, id: 'voice-input-error' })
  }, [dictation.error, t])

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

  // The menu's lists: microphones (named once the app may use one) and transcribing connections
  const [menuOpen, setMenuOpen] = React.useState(false)
  const [devices, setDevices] = React.useState<MediaDeviceInfo[]>([])
  const [engines, setEngines] = React.useState<Array<{ connectionSlug: string; connectionName: string; model: string }> | null>(null)
  React.useEffect(() => {
    if (!menuOpen) return
    let cancelled = false
    navigator.mediaDevices?.enumerateDevices?.()
      .then(list => { if (!cancelled) setDevices(list.filter(d => d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications')) })
      .catch(() => {})
    window.electronAPI.getVoiceEngines?.()
      .then(list => { if (!cancelled) setEngines(list) })
      .catch(() => { if (!cancelled) setEngines([]) })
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

  const languageName = settings.language === 'auto'
    ? t('voice.languageAuto')
    : VOICE_LANGUAGES.find(l => l.code === settings.language)?.name ?? settings.language

  return (
    <div className="relative flex shrink-0 items-center" data-testid="voice-input">
      {state === 'transcribing' ? (
        <span className={cn(CHIP, 'gap-1.5 px-2 text-label-sm')} role="status" data-testid="voice-transcribing">
          <Spinner className="size-3.5" />
          {t('voice.transcribing')}
        </span>
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              className={cn(CHIP, 'w-7', dictation.error && 'text-destructive hover:text-destructive')}
              onClick={() => { dictation.clearError(); dictation.start() }}
              disabled={disabled || busy}
              aria-label={t('voice.dictate')}
              data-testid="voice-mic"
            >
              <Mic className="size-4" aria-hidden="true" />
            </button>
          </TooltipTrigger>
          <TooltipContent>{dictation.error ?? t('voice.dictateHint', { language: languageName })}</TooltipContent>
        </Tooltip>
      )}
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className={cn(CHIP, 'w-6 -ml-1')}
            disabled={disabled || busy}
            aria-label={t('voice.options')}
            data-testid="voice-options"
          >
            <ChevronDown className="size-3" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <StyledDropdownMenuContent side="top" align="end" sideOffset={8} className="max-w-[300px] min-w-[240px]">
          <DropdownMenuLabel className="px-2 py-1 text-label-sm font-medium text-tertiary">{t('voice.microphone')}</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={settings.deviceId} onValueChange={deviceId => update({ deviceId })}>
            <DropdownMenuRadioItem value="" className="text-label">{t('voice.microphoneDefault')}</DropdownMenuRadioItem>
            {devices.map((device, index) => (
              <DropdownMenuRadioItem key={device.deviceId} value={device.deviceId} className="text-label">
                <span className="truncate">{device.label || t('voice.microphoneNumbered', { number: index + 1 })}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <StyledDropdownMenuSeparator />
          <DropdownMenuLabel className="px-2 py-1 text-label-sm font-medium text-tertiary">{t('voice.language')}</DropdownMenuLabel>
          <div className="max-h-48 overflow-y-auto">
            <DropdownMenuRadioGroup value={settings.language} onValueChange={language => update({ language })}>
              <DropdownMenuRadioItem value="auto" className="text-label">{t('voice.languageAuto')}</DropdownMenuRadioItem>
              {VOICE_LANGUAGES.map(language => (
                <DropdownMenuRadioItem key={language.code} value={language.code} className="text-label">{language.name}</DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </div>
          <StyledDropdownMenuSeparator />
          <DropdownMenuLabel className="px-2 py-1 text-label-sm font-medium text-tertiary">{t('voice.engine')}</DropdownMenuLabel>
          {engines === null ? (
            <div className="flex items-center gap-2 px-2 py-1.5 text-label text-tertiary"><Spinner className="size-3.5" />{t('voice.loading')}</div>
          ) : engines.length === 0 ? (
            <div className="px-2 py-1.5 text-label-sm whitespace-normal text-secondary" data-testid="voice-no-engine">{t('voice.noEngine')}</div>
          ) : (
            <DropdownMenuRadioGroup
              value={engines.some(e => e.connectionSlug === settings.engine) ? settings.engine : engines[0]!.connectionSlug}
              onValueChange={engine => update({ engine })}
            >
              {engines.map(engine => (
                <DropdownMenuRadioItem key={engine.connectionSlug} value={engine.connectionSlug} className="text-label">
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate">{engine.connectionName}</span>
                    <span className="truncate text-label-sm text-tertiary">{engine.model}</span>
                  </span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          )}
        </StyledDropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
