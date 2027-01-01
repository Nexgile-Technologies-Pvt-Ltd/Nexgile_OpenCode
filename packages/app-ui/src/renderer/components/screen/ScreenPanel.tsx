/**
 * ScreenPanel — the screen of a cloud workspace for programs that are no web page (MCH-7), in the Browser panel's place
 * beside the transcript (`LiveDock`). Its picture and a person's input go as in the Browser panel (`LiveBrowserView`), and
 * its rules are the same: everybody in the workspace sees it, an editor drives it after Take over until they give it back,
 * and only the owner takes it from another member.
 *
 * - Before anything runs it says how a program gets there, and Start opens an empty screen. After an end it says why.
 * - A workspace that is too small is told so instead (the runner knows its memory).
 * - Beside a thread that works on a machine of its own (MCH-2) it is the screen of that machine. While that sleeps, Start wakes it.
 * - Under the picture: the programs on it, its size, its memory and when it ends; Copy text takes what is marked or was
 *   copied there, Paste text gives it the person's clipboard (as Ctrl+V does), Whole window fills the app's window.
 * - Closing the panel gives the screen back. Turning to the browser does not: the choice above says that they drive.
 */
import * as React from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { Check, Copy, Maximize2, Minimize2, MonitorOff, MoreHorizontal, Clipboard, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { RPC_CHANNELS, SCREEN_LIMITS, type ScreenSize, type ScreenState } from '@nexgile/shared/protocol'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nexgile/ui'
import { browserDockTabsAtom, EMPTY_DOCK_TABS } from '@/atoms/browser-dock'
import { sessionMetaMapAtom } from '@/atoms/sessions'
import { toggleTerminalDockAtom } from '@/atoms/terminal-dock'
import { Button } from '@/components/ui/button'
import { confirmDialog } from '@/components/ui/confirm-dialog'
import { DropdownMenu, DropdownMenuTrigger, StyledDropdownMenuContent, StyledDropdownMenuItem, StyledDropdownMenuSeparator } from '@/components/ui/styled-dropdown'
import { useMemberId, useRoleAllows, useWorkspaceAccessOrOwner } from '@/host'
import { writeClipboard } from '@/lib/clipboard-write'
import { isMac } from '@/lib/platform'
import { getSessionTitle } from '@/utils/session'
import { DockFrame } from '../browser/DockFrame'
import { LiveBrowserView, type LiveViewControls } from '../browser/LiveBrowserView'
import { megabytes, SCREEN_VIEW_ID, screenDriver, screenSource } from './screen-view'

const TOAST_ID = 'workspace-screen'
const ENDED: Record<NonNullable<ScreenState['ended']>, string> = {
  unused: 'cloud.screen.ended.unused',
  stopped: 'cloud.screen.ended.stopped',
  failed: 'cloud.screen.ended.failed',
}
const tell = (error: unknown) => { toast.error(error instanceof Error ? error.message : String(error), { id: TOAST_ID }) }

export function PanelButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={label} onClick={onClick} className="text-secondary hover:text-foreground">{children}</Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  )
}

/** A machine that sleeps takes up to a minute: until it answers, it is asked again. */
const WAKE = { againMs: 3_000, forMs: 180_000 }
async function startScreen(sessionId: string | undefined): Promise<void> {
  const until = Date.now() + WAKE.forMs
  for (;;) {
    try {
      await window.electronAPI.screen.start(sessionId)
      return
    } catch (error) {
      if ((error as { data?: { reason?: unknown } } | null)?.data?.reason !== 'thread_machine_starts' || Date.now() > until) throw error
      await new Promise((resolve) => { setTimeout(resolve, WAKE.againMs) })
    }
  }
}

/** Before there is a picture: what the screen is for, why it ended, and how to begin. */
function NoPicture({ screen, sessionId, mayStart }: { screen: ScreenState; sessionId: string | undefined; mayStart: boolean }) {
  const { t } = useTranslation()
  const toggleTerminal = useSetAtom(toggleTerminalDockAtom)
  const [asked, setAsked] = React.useState(false)
  const starting = screen.status === 'starting' || asked
  const start = async () => {
    setAsked(true)
    await startScreen(sessionId).catch(tell)
    setAsked(false)
  }
  if (screen.status === 'too-small') {
    return (
      <Message title={t(screen.threadId ? 'cloud.screen.thread.tooSmall' : 'cloud.screen.tooSmall')}>
        <p className="max-w-prose">{screen.threadId ? t('cloud.screen.thread.tooSmallHint', { setting: t('projectSettings.worksOn.label') }) : t('cloud.screen.tooSmallHint')}</p>
      </Message>
    )
  }
  if (screen.status === 'not-here') return <Message title={t('cloud.screen.notHere')}><p className="max-w-prose">{screen.reason}</p></Message>
  if (starting) return <Message title={t(screen.status === 'asleep' ? 'cloud.screen.thread.wakes' : 'cloud.screen.starting')} />
  if (screen.status === 'asleep') {
    return (
      <Message title={t(screen.gone ? 'cloud.screen.thread.gone' : 'cloud.screen.thread.asleep')}>
        <p className="max-w-prose">{t(screen.gone ? 'cloud.screen.thread.goneHint' : mayStart ? 'cloud.screen.thread.asleepHint' : 'cloud.screen.thread.asleepHintViewer')}</p>
        {mayStart && !screen.gone && <Button variant="secondary" className="mt-2" onClick={() => { void start() }}>{t('cloud.screen.start')}</Button>}
      </Message>
    )
  }
  // The screen of a computer shows what is there; nothing on it begins or ends with that
  if (screen.of) {
    return (
      <Message title={t(screen.ended === 'failed' ? 'cloud.screen.own.failed' : 'cloud.screen.own.empty')}>
        <p className="max-w-prose">{t('cloud.screen.own.hint')}</p>
        {mayStart && <Button variant="secondary" className="mt-2" onClick={() => { void start() }}>{t('cloud.screen.own.start')}</Button>}
      </Message>
    )
  }
  const ended = screen.ended && t(ENDED[screen.ended])
  return (
    <Message title={ended || t('cloud.screen.empty')}>
      <p>{mayStart ? t('cloud.screen.emptyHint') : t('cloud.screen.emptyHintViewer')}</p>
      {mayStart && (
        <div className="mt-2 flex flex-wrap justify-center gap-2">
          {sessionId && <Button variant="secondary" onClick={() => toggleTerminal({ sessionId, open: true })}>{t('cloud.screen.openTerminal')}</Button>}
          <Button variant="secondary" onClick={() => { void start() }}>{t('cloud.screen.start')}</Button>
        </div>
      )}
    </Message>
  )
}

function Message({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div role="status" data-screen-message="" className="flex flex-1 flex-col items-center justify-center gap-1.5 px-6 text-center text-[0.8125rem] text-secondary">
      <p className="text-[0.875rem] font-medium text-foreground">{title}</p>
      {children}
    </div>
  )
}

export function ScreenPanel({ dockId, sessionId, screen, leading, onClose }: {
  dockId: string
  sessionId: string | undefined
  screen: ScreenState
  leading: React.ReactNode
  onClose: () => void
}) {
  const { t } = useTranslation()
  const [docks, setDocks] = useAtom(browserDockTabsAtom)
  const expanded = docks[dockId]?.expanded ?? false
  const memberId = useMemberId()
  const owner = useWorkspaceAccessOrOwner() === 'owner'
  const mayDrive = useRoleAllows(RPC_CHANNELS.screen.TAKEOVER)
  const sessions = useAtomValue(sessionMetaMapAtom)
  const [whole, setWhole] = React.useState(false)
  const { of, threadId } = screen
  const source = React.useMemo(() => screenSource(isMac, { of, threadId, sessionId }), [of, threadId, sessionId])
  const headRef = React.useRef<HTMLDivElement>(null)
  const controlsRef = React.useRef<LiveViewControls | null>(null)
  const wholeRef = React.useRef<HTMLButtonElement>(null)

  const running = screen.status === 'running'
  const driver = screenDriver(screen, { sub: memberId, sessionId })
  const driving = driver.kind === 'you'
  /** Copy, Paste and the size are theirs who drives, or any editor's while nobody does. */
  const mayUse = mayDrive && (driving || !screen.holder)
  const member = driver.kind === 'member' ? driver.name || t('cloud.browser.anotherMember') : ''
  const otherChat = driver.kind === 'other-agent' ? sessions.get(driver.sessionId) : undefined
  const drives = driver.kind === 'you' ? t('cloud.screen.youDrive')
    : driver.kind === 'member' ? t('cloud.screen.memberDrives', { name: member })
      : driver.kind === 'agent' ? t('cloud.screen.agentDrives')
        : driver.kind === 'nobody' ? t('cloud.screen.nobodyDrives')
          : otherChat ? t('cloud.screen.otherChatDrives', { chat: getSessionTitle(otherChat) }) : t('cloud.screen.otherAgentDrives')

  const { screen: api } = window.electronAPI
  const takeOver = () => { void api.takeover('take-over', sessionId).catch(tell) }
  const giveBack = () => { void api.takeover('give-back', sessionId).catch(tell) }
  const close = () => {
    if (driving) void api.takeover('panel-closed', sessionId).catch(() => {})
    onClose()
  }
  const setSize = (size: ScreenSize) => { void api.setSize(size, sessionId).catch(tell) }
  const end = async () => {
    const sure = screen.of !== undefined || screen.programs.length === 0 || await confirmDialog({
      title: t('cloud.screen.endTitle'),
      description: t('cloud.screen.endHint', { programs: screen.programs.join(', ') }),
      confirmLabel: t('cloud.screen.end'),
    })
    if (sure) await api.stop(sessionId).catch(tell)
  }
  const copyText = async () => {
    try {
      // The Ctrl+C just before it first
      await controlsRef.current?.settled()
      const text = await api.copy(sessionId)
      if (!text) {
        toast(t('cloud.screen.nothingToCopy'), { id: TOAST_ID })
        return
      }
      await writeClipboard(() => navigator.clipboard.writeText(text))
      toast.success(t('cloud.screen.copied'), { id: TOAST_ID })
    } catch (error) {
      tell(error)
    }
  }
  const programs = screen.programs.join(', ')
  const { width, height } = screen.size
  const content = (
    <>
      <div ref={headRef} data-screen-head="" className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-subtle px-2 py-1.5">
        {whole ? <DialogPrimitive.Title className="px-1 text-[0.875rem] font-medium">{t('cloud.screen.name')}</DialogPrimitive.Title> : leading}
        {running && <span role="status" data-screen-driver={driver.kind} title={drives} className="min-w-0 truncate text-[0.8125rem] text-secondary">{drives}</span>}
        <span className="ml-auto" />
        {running && mayDrive && (
          driving ? <Button variant="secondary" onClick={giveBack}>{t('cloud.screen.giveBack')}</Button>
            : driver.kind !== 'member' ? <Button onClick={takeOver}>{t('cloud.screen.takeOver')}</Button>
              : owner ? <Button onClick={takeOver} className="max-w-full"><span className="truncate">{t('cloud.browser.ownerTakeOver', { name: member })}</span></Button>
                : null
        )}
        {mayUse && screen.status !== 'too-small' && screen.status !== 'asleep' && (!screen.of || running) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={t('cloud.screen.more')} className="text-secondary hover:text-foreground"><MoreHorizontal /></Button>
            </DropdownMenuTrigger>
            <StyledDropdownMenuContent align="end" className={whole ? 'z-floating-menu' : undefined}>
              {!screen.of && <div className="px-2 py-1 text-label-sm text-tertiary">{t('cloud.screen.size')}</div>}
              {!screen.of && SCREEN_LIMITS.sizes.map((size) => {
                const chosen = size.width === width && size.height === height
                return (
                  <StyledDropdownMenuItem key={size.width} role="menuitemradio" aria-checked={chosen} onSelect={() => { if (!chosen) setSize(size) }}>
                    <Check aria-hidden="true" className={chosen ? undefined : 'invisible'} />
                    {t('cloud.screen.sizeOf', { ...size })}
                  </StyledDropdownMenuItem>
                )
              })}
              {running && (
                <>
                  {!screen.of && <StyledDropdownMenuSeparator />}
                  <StyledDropdownMenuItem onSelect={() => { void end() }}><MonitorOff aria-hidden="true" />{t(screen.of ? 'cloud.screen.own.end' : 'cloud.screen.end')}</StyledDropdownMenuItem>
                </>
              )}
            </StyledDropdownMenuContent>
          </DropdownMenu>
        )}
        {whole
          ? <PanelButton label={t('cloud.screen.leaveWhole')} onClick={() => setWhole(false)}><Minimize2 /></PanelButton>
          : (
            <>
              <PanelButton
                label={expanded ? t('browser.collapse') : t('browser.expand')}
                onClick={() => setDocks(all => ({ ...all, [dockId]: { ...(all[dockId] ?? EMPTY_DOCK_TABS), expanded: !expanded } }))}
              >
                {expanded ? <Minimize2 /> : <Maximize2 />}
              </PanelButton>
              <PanelButton label={t('cloud.screen.closePane')} onClick={close}><X /></PanelButton>
            </>
          )}
      </div>
      {running ? (
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3">
          {/* In a low window (a page at 200 %) the picture keeps a size one can read, and the panel scrolls */}
          <div className="flex min-h-48 w-full shrink flex-col overflow-hidden rounded-lg bg-fill-hover" style={{ aspectRatio: `${width} / ${height}` }}>
            <LiveBrowserView
              key={threadId ?? 'workspace'}
              instanceId={SCREEN_VIEW_ID}
              source={source}
              pageName={programs || t('cloud.screen.noProgram')}
              interactive={driving}
              fitted={false}
              withheld={false}
              pageRevision={0}
              onLeave={() => headRef.current?.querySelector<HTMLElement>('button:not([tabindex="-1"])')?.focus()}
              controlsRef={controlsRef}
              className="bg-transparent"
            />
          </div>
          <div data-screen-line="" className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-[0.8125rem] text-secondary">
            <p className="min-w-0 flex-1 basis-56 wrap-anywhere">
              <bdi>{programs || t('cloud.screen.noProgram')}</bdi>
              {[
                '',
                ...(threadId ? [t('cloud.screen.thread.itsMachine')] : []),
                t('cloud.screen.sizeOf', { width, height }),
                ...(screen.memoryBytes ? [t('cloud.screen.memory', { count: megabytes(screen.memoryBytes) })] : []),
                ...(screen.of ? [] : [t('cloud.screen.endsAfter', { count: SCREEN_LIMITS.unusedMs / 60_000 })]),
              ].join(' · ')}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {mayUse && <Button variant="secondary" size="sm" onClick={() => { void copyText() }}><Copy />{t('cloud.screen.copyText')}</Button>}
              {driving && <Button variant="secondary" size="sm" onClick={() => controlsRef.current?.paste()}><Clipboard />{t('cloud.screen.pasteText')}</Button>}
              {!whole && <Button ref={wholeRef} variant="secondary" size="sm" onClick={() => setWhole(true)}><Maximize2 />{t('cloud.screen.wholeWindow')}</Button>}
            </div>
          </div>
          {driving && screen.agentSessionId && <p role="status" className="shrink-0 text-[0.8125rem] text-secondary">{t('cloud.screen.agentWaits')}</p>}
        </div>
      ) : <NoPicture screen={screen} sessionId={sessionId} mayStart={mayDrive} />}
    </>
  )

  return (
    <DockFrame data-screen-panel="" role="region" aria-label={t('cloud.screen.name')} expanded={expanded} resizeLabel={t('cloud.screen.resizePanel')}>
      {!whole && content}
      <DialogPrimitive.Root open={whole} onOpenChange={setWhole}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Content
            data-screen-whole=""
            aria-describedby={undefined}
            // Escape is the program's while the picture has the keyboard; twice leaves it, as in the panel
            onEscapeKeyDown={(event) => { if ((document.activeElement as HTMLElement | null)?.closest('[data-browser-live-view]')) event.preventDefault() }}
            onInteractOutside={event => event.preventDefault()}
            // The button that opened it was drawn anew with the panel: the dialog does not find it
            onCloseAutoFocus={(event) => { event.preventDefault(); wholeRef.current?.focus() }}
            className="fixed inset-0 z-fullscreen flex flex-col bg-background outline-none"
          >
            {whole && content}
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </DockFrame>
  )
}
