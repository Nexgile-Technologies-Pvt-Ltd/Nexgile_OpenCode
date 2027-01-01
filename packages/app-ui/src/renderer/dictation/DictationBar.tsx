/**
 * What stands under the words while somebody dictates (EVR-3): the language, how long it has listened, how loud it is, Stop and Send, and where the
 * sound goes. It also asks which model is to be fetched where no connection listens, and says what went wrong without taking the words away.
 *
 * The choices are the browser's own lists: a phone shows them as it shows every list, and they work above any dialog.
 */
import * as React from 'react'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { useTranslation } from 'react-i18next'
import { ChevronDown, Mic, Settings2, X } from 'lucide-react'
import { budgetEndLine } from '@nexgile/shared/budgets'
import { DICTATION_LANGUAGES, dictationLanguage, languageName, type DictationLanguage, type DictationLanguageChoice, type DictationModelId } from '@nexgile/shared/dictation'
import { hostNow } from '@nexgile/ui/host-clock'
import { Button } from '@/components/ui/button'
import { formatHotkeyDisplay } from '@/actions/hotkeys'
import { useMemberId } from '@/host'
import { isMac } from '@/lib/platform'
import { cn } from '@/lib/utils'
import type { DictationControl, ControlState, Way } from './control'
import type { DictationProblem, SpeechFailure } from './session'
import { changeDictationSettings, useDictationSettings } from './settings'

const WAVE_BARS = 24
const MEGABYTE = 1_000_000

const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

/** Those of the person first, then every other by its own name. */
export function languagesInOrder(likely: readonly string[], chosen: DictationLanguageChoice): DictationLanguage[] {
  const first = [...new Set([...(chosen === 'auto' ? [] : [chosen]), ...likely.flatMap((language) => dictationLanguage(language) ?? [])])]
  const rest = DICTATION_LANGUAGES.filter((language) => !first.includes(language)).toSorted((a, b) => languageName(a).localeCompare(languageName(b), shownLocale()))
  return [...first, ...rest]
}

const MODEL_NAMES: Record<DictationModelId, string> = { small: 'dictation.model.small', middle: 'dictation.model.middle', large: 'dictation.model.large' }
const MODEL_TEXTS: Record<DictationModelId, string> = { small: 'dictation.model.smallText', middle: 'dictation.model.middleText', large: 'dictation.model.largeText' }

/** A list of the browser under something of ours: what is shown can say more than the entry. */
function Choice<T extends string>({ label, value, onChange, shown, className, children }: {
  label: string
  value: T
  onChange: (value: T) => void
  /** What stands there; the entry itself when absent. */
  shown?: React.ReactNode
  className?: string
  children: React.ReactNode
}) {
  return (
    <span className={cn('relative inline-flex min-w-0 items-center gap-1 rounded-md has-[select:focus-visible]:outline-2 has-[select:focus-visible]:outline-offset-1 has-[select:focus-visible]:outline-focus', className)}>
      {shown !== undefined && <span aria-hidden="true" className="min-w-0 truncate">{shown}</span>}
      <ChevronDown aria-hidden="true" className={cn('pointer-events-none size-3 shrink-0', shown === undefined && 'absolute right-2')} />
      <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
        className={shown === undefined ? 'h-control w-full min-w-0 appearance-none truncate rounded-md border border-[color:var(--border-control)] bg-raised pl-2.5 pr-6 text-label text-foreground outline-none' : 'absolute inset-0 size-full cursor-pointer opacity-0'}
      >
        {children}
      </select>
    </span>
  )
}

function LanguageChoice({ control, heard }: { control: DictationControl; heard: DictationLanguage | null }) {
  const { t } = useTranslation()
  const { language } = useDictationSettings()
  const isAuto = language === 'auto'
  const known = isAuto ? heard : language
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Choice
        label={t('dictation.language')}
        value={language}
        onChange={(next) => control.setLanguage(next)}
        shown={known ? languageName(known) : t('dictation.anyLanguage')}
        className="h-control-sm rounded-full bg-accent-tint px-2.5 text-label-sm font-medium text-accent"
      >
        <option value="auto">{t('dictation.byItself')}</option>
        {languagesInOrder(navigator.languages ?? [], language).map((code) => <option key={code} value={code} lang={code}>{languageName(code)}</option>)}
      </Choice>
      {isAuto && known && <span className="truncate text-label-sm text-secondary" data-dictation-by-itself="">{t('dictation.byItselfShort')}</span>}
    </span>
  )
}

function Wave({ control, isOn }: { control: DictationControl; isOn: boolean }) {
  const wave = React.useSyncExternalStore(control.onLoudness, control.loudness)
  const shown = Array.from({ length: WAVE_BARS }, (_, i) => wave[wave.length - WAVE_BARS + i] ?? 0)
  return (
    <span className="flex h-8 min-w-0 flex-1 items-center justify-center gap-[3px] overflow-hidden" aria-hidden="true" data-dictation-wave="" data-level={(wave.at(-1) ?? 0).toFixed(2)}>
      {shown.map((level, i) => (
        <span key={i} className={cn('w-[3px] shrink-0 rounded-full', isOn ? 'bg-accent-solid' : 'bg-fill-pressed')} style={{ height: `${Math.round(4 + 26 * level)}px` }} />
      ))}
    </span>
  )
}

/** Where the sound goes, in a sentence that always stands there. */
function Note({ way }: { way: Way | null }) {
  const { t } = useTranslation()
  if (!way) return null
  return <p className="text-label-sm text-secondary" data-dictation-note={way.kind}>{way.kind === 'browser' ? t('dictation.note.here') : t('dictation.note.connection', { name: way.name })}</p>
}

/** Where whoever was asked said no more than a code. */
const REASONS: Partial<Record<SpeechFailure, string>> = {
  busy: 'dictation.reason.busy',
  endpoint_missing: 'dictation.reason.endpoint_missing',
  no_audio: 'dictation.reason.no_audio',
  no_engine: 'dictation.reason.no_engine',
  not_authenticated: 'dictation.reason.not_authenticated',
}

/** What went wrong, as a sentence. */
export function useProblemText(): (problem: DictationProblem, way: Way | null) => string {
  const { t, i18n } = useTranslation()
  const memberId = useMemberId()
  return (problem, way) => {
    if (problem.kind === 'microphone') {
      return t({ denied: 'dictation.problem.denied', missing: 'dictation.problem.missing', busy: 'dictation.problem.busy', asleep: 'dictation.problem.asleep', unavailable: 'dictation.problem.unavailable' }[problem.why])
    }
    if (problem.kind === 'gone') return t('dictation.problem.gone')
    if (problem.kind === 'quiet') return t('dictation.problem.quiet')
    if (problem.end) return budgetEndLine(problem.end, { say: (key, values) => t(key, values), language: i18n.language, isOwn: memberId !== undefined && problem.end.person === memberId, now: new Date(hostNow()) })
    if (problem.code === 'not_allowed') return t('dictation.problem.notAllowed')
    if (way?.kind === 'browser') return t('dictation.problem.model', { reason: problem.message ?? '' })
    if (problem.code === 'network') return t('dictation.problem.network')
    return t('dictation.problem.service', { name: way?.name ?? '', reason: problem.message || t(REASONS[problem.code] ?? 'dictation.reason.request_failed') })
  }
}

function SpeechProblem({ control, state, onCancel }: { control: DictationControl; state: ControlState; onCancel: () => void }) {
  const { t } = useTranslation()
  const say = useProblemText()
  const problem = state.session?.problem
  if (problem?.kind !== 'speech') return null
  const others = (state.ways?.connections ?? []).filter(({ slug, end }) => !end && !(state.way?.kind === 'connection' && state.way.slug === slug))
  const model = state.models.find(({ isHere }) => isHere) ?? state.models.find(({ isProposed }) => isProposed)
  return (
    <div role="alert" className="flex flex-col gap-2 rounded-md bg-destructive-tint px-3 py-2 text-label-sm text-foreground" data-dictation-problem={problem.code}>
      <p>{say(problem, state.way)} {t('dictation.problem.kept')}</p>
      <span className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="secondary" onClick={() => control.tryAgain()}>{t('dictation.tryAgain')}</Button>
        {others.slice(0, 1).map((way) => <Button key={way.slug} type="button" size="sm" variant="secondary" onClick={() => control.useConnection(way)}>{t('dictation.useOther', { name: way.name })}</Button>)}
        {state.way?.kind === 'connection' && model && (
          <Button type="button" size="sm" variant="secondary" disabled={state.fetching !== null} onClick={() => void control.useModel(model.id)}>
            {model.isHere ? t('dictation.useHere') : t('dictation.useHereSize', { size: Math.round(model.bytes / MEGABYTE) })}
          </Button>
        )}
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>{t('dictation.cancel')}</Button>
      </span>
    </div>
  )
}

function Fetching({ fetching }: { fetching: NonNullable<ControlState['fetching']> }) {
  const { t } = useTranslation()
  const percent = Math.floor((fetching.loaded / fetching.total) * 100)
  return (
    <div className="flex flex-col gap-1.5" data-dictation-fetching="">
      <p className="text-label-sm text-secondary" role="status">{t('dictation.model.fetching', { size: Math.round(fetching.total / MEGABYTE) })}</p>
      <progress className="h-1.5 w-full accent-(--accent-solid)" max={100} value={percent} aria-label={t('dictation.model.fetching', { size: Math.round(fetching.total / MEGABYTE) })} />
    </div>
  )
}

/** Which model turns speech into text on this computer: nothing is fetched before somebody says so. */
function ModelQuestion({ control, state, onCancel }: { control: DictationControl; state: ControlState; onCancel: () => void }) {
  const { t } = useTranslation()
  const name = React.useId()
  const [picked, setPicked] = React.useState<DictationModelId | null>(null)
  const model = state.models.find(({ id }) => id === picked) ?? state.models.find(({ isProposed }) => isProposed) ?? state.models[0]
  const why = { browser: 'dictation.model.whyBrowser', gone: 'dictation.model.whyGone', reads: 'dictation.model.whyReads', none: 'dictation.model.whyNone' }[state.ways?.without ?? 'none']
  if (!model) return null
  return (
    <div className="flex flex-col gap-3" role="group" aria-labelledby={`${name}-title`} data-dictation-model="">
      <div className="flex flex-col gap-1">
        <h3 id={`${name}-title`} className="text-label font-medium text-foreground">{t('dictation.model.title')}</h3>
        <p className="text-label-sm text-secondary">{t(why)} {t('dictation.model.text')}</p>
      </div>
      <fieldset className="flex flex-col gap-1.5" disabled={state.fetching !== null}>
        <legend className="sr-only">{t('dictation.model.which')}</legend>
        {state.models.map(({ id, bytes, isHere, isProposed }) => (
          <label key={id} className={cn('flex cursor-pointer items-start gap-2.5 rounded-md px-3 py-2 ring-1 ring-inset', id === model.id ? 'bg-accent-tint ring-focus/55' : 'ring-border hover:bg-fill-hover')}>
            <input type="radio" name={name} value={id} checked={id === model.id} onChange={() => setPicked(id)} className="mt-0.5 accent-(--accent-solid)" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="flex flex-wrap items-baseline gap-x-2 text-label text-foreground">
                {t(MODEL_NAMES[id])}
                <span className="text-label-sm text-secondary">{isHere ? t('dictation.model.here') : t('dictation.model.size', { size: Math.round(bytes / MEGABYTE) })}</span>
                {isProposed && state.models.length > 1 && <span className="text-label-sm text-accent">{t('dictation.model.proposed')}</span>}
              </span>
              <span className="text-label-sm text-secondary">{t(MODEL_TEXTS[id])}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {state.fetching && <Fetching fetching={state.fetching} />}
      {state.modelProblem !== null && <p role="alert" className="text-label-sm text-destructive">{t('dictation.model.failed', { reason: state.modelProblem })}</p>}
      {/* They stay in sight where the question is higher than its room, as in a low window */}
      <div className="sticky bottom-0 -my-2 flex flex-wrap justify-end gap-2 bg-[var(--dictation-ground,var(--surface-raised))] py-2">
        <Button type="button" variant="ghost" onClick={onCancel}>{t('dictation.cancel')}</Button>
        <Button type="button" disabled={state.fetching !== null} onClick={() => void control.useModel(model.id)} data-dictation-fetch="">
          {model.isHere ? t('dictation.model.use') : t('dictation.model.fetch', { size: Math.round(model.bytes / MEGABYTE) })}
        </Button>
      </div>
    </div>
  )
}

/** The way and the microphone, for whoever looks for them. */
function Options({ control, state }: { control: DictationControl; state: ControlState }) {
  const { t } = useTranslation()
  const { deviceId } = useDictationSettings()
  const [devices, setDevices] = React.useState<MediaDeviceInfo[]>([])
  React.useEffect(() => {
    let isGone = false
    void navigator.mediaDevices?.enumerateDevices?.()
      .then((all) => { if (!isGone) setDevices(all.filter((device) => device.kind === 'audioinput' && device.deviceId !== 'default' && device.deviceId !== 'communications')) })
      .catch(() => {})
    return () => { isGone = true }
  }, [])
  const chosen = state.way?.kind === 'connection' ? `connection:${state.way.slug}` : state.way ? `browser:${state.way.model}` : ''
  const pick = (value: string) => {
    const [kind, ...rest] = value.split(':')
    const id = rest.join(':')
    const connection = state.ways?.connections.find(({ slug }) => slug === id)
    if (kind === 'connection' && connection) control.useConnection(connection)
    else if (kind === 'browser') void control.useModel(id as DictationModelId)
  }
  return (
    <div className="grid grid-cols-1 gap-3 @[26rem]/dictation:grid-cols-2" data-dictation-options="">
      <label className="flex min-w-0 flex-col gap-1 text-label-sm text-secondary">
        {t('dictation.way')}
        <Choice label={t('dictation.way')} value={chosen} onChange={pick}>
          {(state.ways?.connections ?? []).map(({ slug, name, end }) => <option key={slug} value={`connection:${slug}`} disabled={!!end}>{name}</option>)}
          {state.models.map(({ id, bytes, isHere }) => (
            <option key={id} value={`browser:${id}`}>{isHere ? t('dictation.wayHere', { model: t(MODEL_NAMES[id]) }) : t('dictation.wayHereSize', { model: t(MODEL_NAMES[id]), size: Math.round(bytes / MEGABYTE) })}</option>
          ))}
        </Choice>
      </label>
      <label className="flex min-w-0 flex-col gap-1 text-label-sm text-secondary">
        {t('dictation.microphone')}
        <Choice label={t('dictation.microphone')} value={devices.some((device) => device.deviceId === deviceId) ? deviceId : ''} onChange={(next) => changeDictationSettings({ deviceId: next })}>
          <option value="">{t('dictation.microphoneUsual')}</option>
          {devices.filter((device) => device.deviceId).map((device, i) => <option key={device.deviceId} value={device.deviceId}>{device.label || t('dictation.microphoneNumber', { number: i + 1 })}</option>)}
        </Choice>
      </label>
    </div>
  )
}

/** On a narrow bar the wave and the buttons have a line of their own; one button needs less for one line than two. */
const ROWS = {
  withSend: {
    time: '@[34rem]/dictation:order-3 @[34rem]/dictation:ml-0',
    wave: '@[34rem]/dictation:order-2 @[34rem]/dictation:w-auto @[34rem]/dictation:flex-1',
    buttons: '@[34rem]/dictation:order-4 @[34rem]/dictation:flex @[34rem]/dictation:w-auto @[34rem]/dictation:gap-2',
  },
  alone: {
    time: '@[25rem]/dictation:order-3 @[25rem]/dictation:ml-0',
    wave: '@[25rem]/dictation:order-2 @[25rem]/dictation:w-auto @[25rem]/dictation:flex-1',
    buttons: '@[25rem]/dictation:order-4 @[25rem]/dictation:flex @[25rem]/dictation:w-auto @[25rem]/dictation:gap-2',
  },
}

export interface DictationBarProps {
  control: DictationControl
  state: ControlState
  /** Words that may still change are shown in the field itself, not here. */
  showsPending?: boolean
  /** Sends what is written after the last words; no Send without it. */
  onSend?: () => void
  /** The person ended it here: the field has the focus again. */
  onEnd?: () => void
  className?: string
}

/** Why it ended by itself, or did not begin: a sentence until it is closed or the next dictation begins. */
function Ended({ control, state, className }: Pick<DictationBarProps, 'control' | 'state' | 'className'>) {
  const { t } = useTranslation()
  const say = useProblemText()
  if (!state.problem) return null
  return (
    <div role="alert" className={cn('flex items-start gap-2 text-label-sm text-destructive', className)} data-dictation-ended={state.problem.kind}>
      <p className="min-w-0 flex-1 py-1">{say(state.problem, null)}</p>
      <Button type="button" size="icon-sm" variant="ghost" aria-label={t('common.close')} onClick={() => control.clearProblem()}><X aria-hidden="true" /></Button>
    </div>
  )
}

export function DictationBar({ control, state, showsPending = false, onSend, onEnd, className }: DictationBarProps) {
  const { t } = useTranslation()
  const [isOpen, setIsOpen] = React.useState(false)
  const { session, phase } = state
  const isFinishing = session?.phase === 'finishing'
  const isListening = session?.phase === 'listening'
  const cancel = () => {
    control.cancel()
    onEnd?.()
  }
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    event.stopPropagation()
    cancel()
  }
  if (phase === 'off') return <Ended control={control} state={state} className={className} />
  if (phase === 'model') return <div className={cn('@container/dictation', className)} onKeyDown={onKeyDown}><ModelQuestion control={control} state={state} onCancel={cancel} /></div>
  const emptyLine = (session: ControlState['session']): string => session?.isWorking ? t('dictation.working') : isListening && !session?.isWritten ? t('dictation.speakNow') : ''
  const status = isFinishing ? t('dictation.finishing') : isListening ? t('dictation.listening') : t('dictation.starting')
  const row = onSend ? ROWS.withSend : ROWS.alone
  return (
    <div className={cn('@container/dictation flex flex-col gap-2', className)} role="group" aria-label={t('dictation.title')} data-dictation-bar={session?.phase ?? 'starting'} data-dictation-working={session?.isWorking || undefined} onKeyDown={onKeyDown}>
      <span className="sr-only" role="status">{status}</span>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <LanguageChoice control={control} heard={session?.heardLanguage ?? null} />
        <span className={cn('ml-auto text-label tabular-nums text-foreground', row.time)} data-dictation-time="">{isListening || isFinishing ? clock(session.seconds) : '…'}</span>
        <span className={cn('flex w-full min-w-0', row.wave)}><Wave control={control} isOn={isListening} /></span>
        <span className={cn('grid w-full grid-flow-col auto-cols-fr gap-2.5', row.buttons)}>
          <Button type="button" variant="secondary" size="lg" disabled={isFinishing} onClick={() => { void control.stop(); onEnd?.() }} data-dictation-stop="">{t(isFinishing ? 'dictation.finishing' : 'dictation.stop')}</Button>
          {onSend && <Button type="button" size="lg" disabled={isFinishing} onClick={onSend} data-dictation-send="">{t('dictation.send')}</Button>}
        </span>
      </div>
      {showsPending && (
        <p className="min-h-5 text-label text-tertiary" data-dictation-pending="">{session?.pending ? t('dictation.pending', { words: session.pending }) : emptyLine(session)}</p>
      )}
      <SpeechProblem control={control} state={state} onCancel={cancel} />
      {state.fetching && <Fetching fetching={state.fetching} />}
      {state.modelProblem !== null && <p role="alert" className="text-label-sm text-destructive">{t('dictation.model.failed', { reason: state.modelProblem })}</p>}
      {isOpen && <Options control={control} state={state} />}
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1"><Note way={state.way} /></div>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={t('dictation.options')} title={t('dictation.options')} aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)}><Settings2 aria-hidden="true" /></Button>
      </div>
    </div>
  )
}

/** A press held this long listens until it is let go. */
export const HOLD_MS = 400

export interface DictationMicProps {
  control: DictationControl
  state: ControlState
  disabled?: boolean
  className?: string
  style?: React.CSSProperties
  /** Goes to the field first: the words go where its caret is. */
  onStart?: () => void
  /** The keys that do the same. */
  keys: string
}

/** The microphone: a press starts to listen; held, it listens until it is let go. */
export function DictationMic({ control, state, disabled, className, style, onStart, keys }: DictationMicProps) {
  const { t } = useTranslation()
  const say = useProblemText()
  const let_go = React.useRef<(() => void) | null>(null)
  React.useEffect(() => () => let_go.current?.(), [])
  const start = () => {
    onStart?.()
    void control.start()
  }
  const onPointerDown = (event: React.PointerEvent) => {
    if (event.button !== 0 || disabled) return
    // the field keeps the focus and its caret
    event.preventDefault()
    const at = Date.now()
    start()
    const up = (isRelease: boolean) => {
      window.removeEventListener('pointerup', released, true)
      window.removeEventListener('pointercancel', cancelled, true)
      let_go.current = null
      if (isRelease && Date.now() - at >= HOLD_MS && control.snapshot().phase === 'on') void control.stop()
    }
    const released = () => up(true)
    const cancelled = () => up(false)
    let_go.current?.()
    let_go.current = cancelled
    window.addEventListener('pointerup', released, true)
    window.addEventListener('pointercancel', cancelled, true)
  }
  const label = t('dictation.start')
  const hint = t('dictation.startHint', { keys: formatHotkeyDisplay(keys) })
  return (
    <button
      type="button"
      className={cn('flex size-control items-center justify-center rounded-full text-secondary hover:bg-fill-hover hover:text-foreground disabled:pointer-events-none disabled:text-disabled focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus', state.problem && 'text-destructive hover:text-destructive', className)}
      onPointerDown={onPointerDown}
      // Enter and the space bar: a press of the pointer has begun already
      onClick={(event) => { if (event.detail === 0) start() }}
      disabled={disabled || state.phase === 'starting'}
      aria-label={label}
      aria-keyshortcuts={isMac ? 'Meta+Shift+Space' : 'Control+Shift+Space'}
      title={state.problem ? say(state.problem, null) : hint}
      style={style}
      data-dictation-mic=""
    >
      <Mic aria-hidden="true" className="size-4" />
    </button>
  )
}
