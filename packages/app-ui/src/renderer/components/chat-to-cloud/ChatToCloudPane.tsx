/**
 * The panel "Go on in the cloud" beside a chat of this computer (CLI-5, docs/cloud/move-a-chat.md): where it goes, what goes
 * along and what stays, the keys that the person decides about, and then how far it is. Nothing leaves this computer before
 * the button is pressed. The work goes on when the panel is closed, and when the app is.
 */
import * as React from 'react'
import { useAtomValue } from 'jotai'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, Check, X } from 'lucide-react'
import { formatFileSize, Spinner } from '@nexgile/ui'
import type { KeyDecision, MoveLook } from '@nexgile/shared/chat-moves/types'
import type { MoveOrganisation, MoveProblem, MoveStep, MoveTargets, MoveUnderWay } from '@nexgile/shared/chat-moves/to-cloud'
import { chatsToCloudAtom, moveOfChat } from '@/atoms/chats-to-cloud'
import { SidePaneEdge, useSidePaneWidth } from '@/components/app-shell/SidePaneEdge'
import { Button, IconButton } from '@/components/ui/button'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select'
import { hasOpenOverlay } from '@/lib/overlay-detection'
import { cn } from '@/lib/utils'
import { firstPlace, newPlaceOf, placeOf, targetsOf } from './places'
import { WhatGoesAlong } from './WhatGoesAlong'
import { PROBLEM_WORDS, STEP_WORDS } from './words'

const WIDTH_KEY = 'nexgile.chatToCloud.width'
const DEFAULT_WIDTH = 460
const MIN_WIDTH = 320
const MAX_WIDTH = 800
/** While a new workspace is made in the browser. */
const LOOK_FOR_NEW_MS = 5_000

const messageOf = (error: unknown): string => (error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error))

type Loaded<T> = { state: 'loading' } | { state: 'ready'; value: T } | { state: 'failed' }

/** Asked again with `again`; what was there stays on the screen until the new answer comes. */
function useAnswer<T>(ask: () => Promise<T>): [Loaded<T>, () => void] {
  const [answer, setAnswer] = React.useState<Loaded<T>>({ state: 'loading' })
  const [turn, setTurn] = React.useState(0)
  React.useEffect(() => {
    let isStale = false
    ask().then(value => { if (!isStale) setAnswer({ state: 'ready', value }) }, () => { if (!isStale) setAnswer({ state: 'failed' }) })
    return () => { isStale = true }
  }, [ask, turn])
  return [answer, React.useCallback(() => setTurn(current => current + 1), [])]
}

/** The menu that opened the panel gives the focus back to its button while it closes: the panel takes it from there, until the person does something. */
function holdFocus(panel: HTMLElement | null): (() => void) | undefined {
  if (!panel) return undefined
  const take = () => panel.focus({ preventScroll: true })
  const onFocus = ({ target }: FocusEvent) => { if (!(target instanceof Node && panel.contains(target))) queueMicrotask(take) }
  const end = () => {
    clearTimeout(timer)
    document.removeEventListener('focusin', onFocus)
    document.removeEventListener('keydown', end, true)
    document.removeEventListener('pointerdown', end, true)
  }
  const timer = setTimeout(end, 600)
  take()
  document.addEventListener('focusin', onFocus)
  document.addEventListener('keydown', end, true)
  document.addEventListener('pointerdown', end, true)
  return end
}

interface ChatToCloudPaneProps {
  sessionId: string
  workspaceId: string
  /** The agent works: the chat goes when the answer is there. */
  isProcessing: boolean
  onClose: () => void
}

export function ChatToCloudPane({ sessionId, workspaceId, isProcessing, onClose }: ChatToCloudPaneProps) {
  const { t } = useTranslation()
  const { width, setWidth, keep } = useSidePaneWidth(WIDTH_KEY, MIN_WIDTH, MAX_WIDTH)
  const move = moveOfChat(useAtomValue(chatsToCloudAtom), sessionId)
  // After a move that is over, or whose reason needs another look, the person begins again
  const [passed, setPassed] = React.useState<string | null>(null)
  const panelRef = React.useRef<HTMLElement>(null)
  const titleId = React.useId()
  React.useEffect(() => holdFocus(panelRef.current), [sessionId])

  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented || hasOpenOverlay()) return
    event.preventDefault()
    event.stopPropagation()
    onClose()
  }

  return (
    <aside
      ref={panelRef}
      aria-labelledby={titleId}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      data-testid="chat-to-cloud"
      style={{ '--chat-to-cloud-width': `${width ?? DEFAULT_WIDTH}px` } as React.CSSProperties}
      className={cn(
        'relative flex h-full w-[var(--chat-to-cloud-width)] min-w-0 shrink-0 flex-col border-l border-subtle bg-background outline-none',
        // A narrow chat page: a sheet over the transcript, as the creation panel
        '@max-[899px]/chatpage:absolute @max-[899px]/chatpage:inset-y-0 @max-[899px]/chatpage:right-0 @max-[899px]/chatpage:z-20',
        '@max-[899px]/chatpage:w-[min(92%,var(--chat-to-cloud-width))] @max-[899px]/chatpage:shadow-modal-small',
      )}
    >
      <SidePaneEdge label={t('chat.toCloud.resize')} min={MIN_WIDTH} max={MAX_WIDTH} onResize={setWidth} onResized={keep} className="@max-[899px]/chatpage:hidden" />
      <div className="flex h-11 shrink-0 items-center gap-1 border-b border-subtle pl-4 pr-2">
        <h2 id={titleId} className="min-w-0 flex-1 truncate text-label font-medium text-foreground">{t('chat.toCloud.title')}</h2>
        <IconButton tooltipSide="bottom" size="md" aria-label={t('common.close')} tooltip icon={<X className="size-4" />} onClick={onClose} />
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3">
        {move && move.id !== passed
          ? <Progress move={move} onAgain={() => setPassed(move.id)} />
          : <Choose sessionId={sessionId} workspaceId={workspaceId} isProcessing={isProcessing} />}
      </div>
    </aside>
  )
}

function Note({ children, isAlert }: { children: React.ReactNode; isAlert?: boolean }) {
  return (
    <div className="flex gap-2 rounded-lg bg-info-tint p-3 text-label text-foreground" role={isAlert ? 'alert' : 'status'} data-testid="chat-to-cloud-note">
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-info" aria-hidden />
      <div className="min-w-0 flex-1 break-words">{children}</div>
    </div>
  )
}

const Waiting = ({ children }: { children: React.ReactNode }) => (
  <p className="flex items-center gap-2 text-label text-secondary" role="status"><Spinner className="text-caption" />{children}</p>
)

// ── before it is sent ───────────────────────────────────────────────────────

function Choose({ sessionId, workspaceId, isProcessing }: Pick<ChatToCloudPaneProps, 'sessionId' | 'workspaceId' | 'isProcessing'>) {
  const { t } = useTranslation()
  const [look, lookAgain] = useAnswer(React.useCallback(() => window.electronAPI.lookAtChatToCloud(workspaceId, sessionId), [workspaceId, sessionId]))
  const [targets, askTargets] = useAnswer(React.useCallback(() => window.electronAPI.getChatToCloudTargets(workspaceId, sessionId), [workspaceId, sessionId]))
  // The agent answered: what goes along is another thing now
  const wasProcessing = React.useRef(isProcessing)
  React.useEffect(() => {
    if (wasProcessing.current && !isProcessing) lookAgain()
    wasProcessing.current = isProcessing
  }, [isProcessing, lookAgain])

  const problem: MoveProblem | null = isProcessing ? 'busy' : look.state === 'failed' ? 'failed' : look.state === 'ready' && 'problem' in look.value ? look.value.problem : null
  if (problem) {
    return (
      <Note>
        {t(PROBLEM_WORDS[problem])}
        {problem !== 'busy' && problem !== 'no_chat' && <div className="mt-2"><Button type="button" size="sm" variant="secondary" onClick={lookAgain}>{t('chat.toCloud.lookAgain')}</Button></div>}
      </Note>
    )
  }
  if (targets.state === 'failed') return <Note>{t(PROBLEM_WORDS.unreachable)} <Again onClick={askTargets} /></Note>
  if (targets.state === 'ready' && targets.value.state !== 'ok') return <NoTargets state={targets.value.state} onAgain={askTargets} />
  if (look.state !== 'ready' || targets.state !== 'ready' || targets.value.state !== 'ok') return <Waiting>{t('chat.toCloud.looking')}</Waiting>
  return <Form look={look.value as MoveLook} organisations={targets.value.organisations} askTargets={askTargets} sessionId={sessionId} workspaceId={workspaceId} />
}

const Again = ({ onClick }: { onClick: () => void }) => {
  const { t } = useTranslation()
  return <div className="mt-2"><Button type="button" size="sm" variant="secondary" onClick={onClick}>{t('chat.toCloud.tryAgain')}</Button></div>
}

function NoTargets({ state, onAgain }: { state: Exclude<MoveTargets['state'], 'ok'>; onAgain: () => void }) {
  const { t } = useTranslation()
  if (state === 'needs_sign_in') return <Note>{t(PROBLEM_WORDS.needs_sign_in)}<SignIn onSignedIn={onAgain} /></Note>
  return <Note>{t(PROBLEM_WORDS[state])}<Again onClick={onAgain} /></Note>
}

function SignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const { t } = useTranslation()
  const [isBusy, setBusy] = React.useState(false)
  const [message, setMessage] = React.useState<string | null>(null)
  const signIn = async () => {
    setBusy(true)
    setMessage(null)
    try {
      const result = await window.electronAPI.signInToCloudAccount()
      if (result.state === 'signed_in') onSignedIn()
      else setMessage('message' in result && result.message ? result.message : t('chat.toCloud.signInEnded'))
    } catch (error) {
      setMessage(messageOf(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="mt-2">
      <Button type="button" size="sm" variant="secondary" disabled={isBusy} onClick={() => void signIn()}>{isBusy && <Spinner className="text-caption" />}{t('chat.toCloud.signIn')}</Button>
      {message && <p className="mt-1.5 text-label-sm">{message}</p>}
    </div>
  )
}

function Form({ look, organisations, askTargets, sessionId, workspaceId }: { look: MoveLook; organisations: MoveOrganisation[]; askTargets: () => void; sessionId: string; workspaceId: string }) {
  const { t } = useTranslation()
  const [chosen, setChosen] = React.useState<string | null>(() => firstPlace(organisations))
  const [answers, setAnswers] = React.useState<Record<string, KeyDecision>>({})
  const [isBusy, setBusy] = React.useState(false)
  const [failed, setFailed] = React.useState<string | null>(null)
  const targets = targetsOf(organisations)
  const target = targets.find(one => placeOf(one) === chosen)
  const isNew = organisations.find(one => newPlaceOf(one.id) === chosen)
  const workspace = target && organisations.find(one => one.id === target.orgId)?.workspaces.find(one => one.id === target.workspaceId)
  const open = look.keys.filter(key => !answers[key.id]).length
  const isBlocked = look.folders.some(folder => folder.blocked)
  const hasRepository = look.folders.some(folder => folder.kind === 'repository')
  const reasonId = React.useId()
  const whereId = React.useId()

  // Made in the browser: it is taken as soon as it is there
  const [waitsIn, setWaitsIn] = React.useState<{ orgId: string; known: string[] } | null>(null)
  React.useEffect(() => {
    if (!waitsIn) return
    const made = targets.find(one => one.orgId === waitsIn.orgId && !waitsIn.known.includes(one.workspaceId))
    if (made) {
      setChosen(placeOf(made))
      setWaitsIn(null)
      return
    }
    const timer = setInterval(askTargets, LOOK_FOR_NEW_MS)
    return () => clearInterval(timer)
  }, [waitsIn, organisations, askTargets]) // eslint-disable-line react-hooks/exhaustive-deps -- `targets` is made of `organisations`

  const makeNew = async () => {
    if (!isNew?.newWorkspaceUrl) return
    setWaitsIn({ orgId: isNew.id, known: isNew.workspaces.map(one => one.id) })
    await window.electronAPI.openUrl(isNew.newWorkspaceUrl).catch(error => { setWaitsIn(null); setFailed(messageOf(error)) })
  }
  const send = async () => {
    if (!target) return
    setBusy(true)
    setFailed(null)
    try {
      await window.electronAPI.sendChatToCloud({ workspaceId, sessionId, target, answers })
    } catch (error) {
      setFailed(messageOf(error))
      setBusy(false)
    }
  }

  const reason = isBlocked ? t('chat.toCloud.why.blocked') : isNew ? null : open ? t('chat.toCloud.why.keys', { count: open }) : !target ? t('chat.toCloud.why.nowhere') : null
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <label id={whereId} className="text-label font-medium text-foreground">{t('chat.toCloud.where')}</label>
        {chosen === null
          ? <p className="text-label text-secondary">{t('chat.toCloud.why.nowhere')}</p>
          : (
            <Select value={chosen} onValueChange={value => { setChosen(value); setWaitsIn(null) }} disabled={isBusy}>
              <SelectTrigger aria-labelledby={whereId} data-testid="chat-to-cloud-where"><SelectValue /></SelectTrigger>
              <SelectContent>
                {organisations.map(one => (
                  <SelectGroup key={one.id}>
                    {organisations.length > 1 && <SelectLabel>{one.name}</SelectLabel>}
                    {one.workspaces.map(({ id, name, hasRepository: has }) => (
                      <SelectItem key={id} value={placeOf({ orgId: one.id, workspaceId: id })}>
                        {t('chat.toCloud.place', { workspace: name, organisation: one.name })}{has && ` · ${t('chat.toCloud.hasRepository')}`}
                      </SelectItem>
                    ))}
                    {one.newWorkspaceUrl && <SelectItem value={newPlaceOf(one.id)}>{t('chat.toCloud.newPlace', { organisation: one.name })}{one.repository && ` · ${t('chat.toCloud.withRepository')}`}</SelectItem>}
                  </SelectGroup>
                ))}
              </SelectContent>
            </Select>
          )}
        {workspace && workspace.state !== 'running' && <p className="text-label-sm text-secondary">{t('chat.toCloud.sleeps')}</p>}
        {workspace && hasRepository && !workspace.hasRepository && <p className="text-label-sm text-secondary" data-testid="chat-to-cloud-unknown">{t('chat.toCloud.unknownRepository')}</p>}
        {isNew && (waitsIn ? <Waiting>{t('chat.toCloud.waitsForNew')}</Waiting> : <p className="text-label-sm text-secondary">{t('chat.toCloud.newHint')}</p>)}
      </div>
      <div className="flex flex-col gap-1">
        <h3 className="text-label font-medium text-foreground">{t('chat.toCloud.along')}</h3>
        <WhatGoesAlong look={look} answers={answers} onAnswer={(id, answer) => setAnswers(current => ({ ...current, [id]: answer }))} />
      </div>
      {failed && <Note isAlert>{failed}</Note>}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        {isNew
          ? <Button type="button" size="lg" disabled={waitsIn !== null || isBlocked} aria-describedby={reason ? reasonId : undefined} onClick={() => void makeNew()}>{t('chat.toCloud.makeNew')}</Button>
          : (
            <Button type="button" size="lg" disabled={isBusy || reason !== null} aria-describedby={reason ? reasonId : undefined} onClick={() => void send()} data-testid="chat-to-cloud-send">
              {isBusy && <Spinner className="text-caption" />}{t('chat.toCloud.title')}
            </Button>
          )}
        <span className="text-label text-secondary" data-testid="chat-to-cloud-size">{formatFileSize(look.bytes)}</span>
        {reason && <span id={reasonId} className="basis-full text-label-sm text-secondary">{reason}</span>}
      </div>
    </>
  )
}

// ── on its way ──────────────────────────────────────────────────────────────

const STEPS = ['waking', 'packing', 'sending', 'taking'] as const

function Progress({ move, onAgain }: { move: MoveUnderWay; onAgain: () => void }) {
  const { t } = useTranslation()
  const [isBusy, setBusy] = React.useState(false)
  const [failed, setFailed] = React.useState<string | null>(null)
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    setFailed(null)
    try {
      await work()
    } catch (error) {
      setFailed(messageOf(error))
    } finally {
      setBusy(false)
    }
  }
  const place = t('chat.toCloud.place', { workspace: move.target.workspace, organisation: move.target.organisation })

  if (move.step === 'done') {
    return (
      <>
        <p className="flex items-start gap-2 text-label text-foreground" role="status"><Check aria-hidden className="mt-0.5 size-4 shrink-0 text-accent" />{t('chat.toCloud.arrived', { workspace: place })}</p>
        <p className="text-label-sm text-secondary">{t('chat.toCloud.staysHere')}</p>
        <div className="flex flex-wrap gap-2">
          {move.url && <Button type="button" size="lg" onClick={() => void run(() => window.electronAPI.openUrl(move.url!))}>{t('chat.toCloud.openThere')}</Button>}
          <Button type="button" size="lg" variant="ghost" onClick={onAgain}>{t('chat.toCloud.sendOnceMore')}</Button>
        </div>
        {failed && <Note isAlert>{failed}</Note>}
      </>
    )
  }

  const goOn = () => run(() => window.electronAPI.goOnWithChatToCloud(move.id))
  const stop = () => run(() => window.electronAPI.stopChatToCloud(move.id))
  if (move.step === 'failed') {
    const problem = move.problem ?? 'failed'
    return (
      <>
        <p className="text-label text-secondary">{place}</p>
        <Note isAlert>
          {t(PROBLEM_WORDS[problem])}
          {problem === 'needs_sign_in' && <SignIn onSignedIn={() => void goOn()} />}
        </Note>
        <div className="flex flex-wrap gap-2">
          {move.canGoOn
            ? problem !== 'needs_sign_in' && <Button type="button" disabled={isBusy} onClick={() => void goOn()}>{t('chat.toCloud.tryAgain')}</Button>
            : <Button type="button" disabled={isBusy} onClick={() => void run(async () => { await window.electronAPI.stopChatToCloud(move.id); onAgain() })}>{t('chat.toCloud.lookAgain')}</Button>}
          <Button type="button" variant="ghost" disabled={isBusy} onClick={() => void stop()}>{t('chat.toCloud.stop')}</Button>
        </div>
        {failed && <Note isAlert>{failed}</Note>}
      </>
    )
  }

  const at = STEPS.indexOf(move.step as typeof STEPS[number])
  const percent = move.bytes ? Math.floor((move.sentBytes / move.bytes) * 100) : 0
  return (
    <>
      <p className="text-label text-secondary">{place}</p>
      <ol className="flex flex-col gap-2" data-testid="chat-to-cloud-steps" data-step={move.step}>
        {STEPS.map((step, index) => (
          <li key={step} aria-current={index === at ? 'step' : undefined} className={cn('flex items-center gap-2 text-label', index === at ? 'text-foreground' : 'text-tertiary')}>
            {index < at ? <Check aria-hidden className="size-4 shrink-0 text-accent" /> : index === at ? <span className="flex size-4 shrink-0 items-center justify-center"><Spinner className="text-caption" /></span> : <span aria-hidden className="size-4 shrink-0" />}
            <span className="min-w-0 flex-1">{t(STEP_WORDS[step])}</span>
            {step === 'sending' && index === at && <span className="shrink-0 text-label-sm text-secondary tabular-nums">{t('chat.toCloud.sentOf', { sent: formatFileSize(move.sentBytes), all: formatFileSize(move.bytes) })}</span>}
          </li>
        ))}
      </ol>
      {move.step === 'sending' && (
        <div className="h-1 overflow-hidden rounded-full bg-fill-pressed" role="progressbar" aria-label={t(STEP_WORDS.sending)} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
          <div className="h-full bg-accent-solid" style={{ width: `${percent}%` }} />
        </div>
      )}
      <p className="sr-only" role="status">{t(STEP_WORDS[move.step as Exclude<MoveStep, 'failed' | 'stopped'>])}</p>
      {move.isCutOff && <Note>{t('chat.toCloud.cutOff')}</Note>}
      <p className="text-label-sm text-secondary">{t('chat.toCloud.goesOnClosed')}</p>
      <div><Button type="button" variant="secondary" disabled={isBusy} onClick={() => void stop()}>{t('chat.toCloud.stop')}</Button></div>
      {failed && <Note isAlert>{failed}</Note>}
    </>
  )
}
