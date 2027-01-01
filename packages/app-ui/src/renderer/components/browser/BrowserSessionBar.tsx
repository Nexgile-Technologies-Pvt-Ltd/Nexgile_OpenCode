/**
 * BrowserSessionBar — the browser sessions open in a chat's Browser panel, and who drives the one on
 * screen (BRW-02).
 *
 * "Your browsing" is the user's own tabs; each of the agent's sessions ("Task" for its main one,
 * "Task · name" for one a call named) has its own cookies and storage. The picker switches the
 * panel between them; the status line says whether the agent is working there, waiting for an
 * answer in the chat, or idle; Any site and Mocked badges flag a session that is not limited to
 * the allowed sites, or whose requests the agent answers itself. Close this session ends one of
 * the agent's sessions: its next call starts it over, and is told so. Take over hands one of the
 * agent's sessions to the user (BRW-03): the agent's browser calls wait until Give back, or until
 * the user sends it a message. A session the agent made a phone or tablet shows it ("Phone · Pixel
 * 7"), with Dark mode / Media and Offline badges for what it emulates (BRW-10). Pause holds the
 * agent's next browser call in front of the browser and
 * names it; Step runs that one call and holds the next; Resume lets them all go (BRW-04).
 * In the cloud (WEB-08) several members share the session: with `memberId` given, a session another
 * member has says so by name and offers neither Give back nor Take over (the owner's "Take it from"
 * is the live view's line), and a role that may not take a browser over (a viewer) gets no actions.
 */

import * as React from 'react'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { useTranslation } from 'react-i18next'
import { Hand, Pause, Play, StepForward, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { DEFAULT_BROWSER_SESSION, describeBrowserMediaState, RPC_CHANNELS } from '@nexgile/shared/protocol'
import { useRoleAllows } from '@/host'
import type { BrowserInstanceInfo } from '../../../shared/types'

/** The panel's entry for the user's own tabs. */
export const YOUR_BROWSING_KEY = 'yours'

export interface BrowserPanelSession {
  /** `yours`, or `task:<name>` for one of the agent's sessions. */
  key: string
  /** The agent's session name ("main" or the one a call gave); none for the user's own browsing. */
  name: string | null
  /** The browser instance the entry shows (the user's first tab, for "Your browsing"; none before one opens). */
  instanceId: string | null
}

function taskSessionName(info: BrowserInstanceInfo | undefined): string {
  return info?.browserSession || DEFAULT_BROWSER_SESSION
}

/**
 * The panel's sessions: the user's own browsing, then the chat's agent sessions ("main" first, then
 * by name). `boundId` is the chat's main browser; other agent sessions are the instances it owns.
 */
export function listBrowserPanelSessions(args: {
  sessionId: string
  tabs: string[]
  boundId: string | null
  infos: Record<string, BrowserInstanceInfo>
}): BrowserPanelSession[] {
  const { sessionId, tabs, boundId, infos } = args
  const task: BrowserPanelSession[] = []
  const taskIds = new Set<string>()
  if (boundId && infos[boundId]) {
    task.push({ key: `task:${DEFAULT_BROWSER_SESSION}`, name: DEFAULT_BROWSER_SESSION, instanceId: boundId })
    taskIds.add(boundId)
  }
  const named = Object.values(infos)
    .filter(info => info.ownerSessionId === sessionId && taskSessionName(info) !== DEFAULT_BROWSER_SESSION)
    .sort((a, b) => taskSessionName(a).localeCompare(taskSessionName(b), shownLocale()))
  for (const info of named) {
    const name = taskSessionName(info)
    if (task.some(s => s.name === name)) continue
    task.push({ key: `task:${name}`, name, instanceId: info.id })
    taskIds.add(info.id)
  }
  const yourTab = tabs.find(id => !taskIds.has(id)) ?? null
  return [{ key: YOUR_BROWSING_KEY, name: null, instanceId: yourTab }, ...task]
}

/** The entry the active tab belongs to: one of the agent's sessions, else the user's own browsing. */
export function currentBrowserPanelSession(sessions: BrowserPanelSession[], active: string | null): BrowserPanelSession | undefined {
  return sessions.find(s => s.name !== null && s.instanceId === active) ?? sessions.find(s => s.key === YOUR_BROWSING_KEY)
}

interface BrowserSessionBarProps {
  sessions: BrowserPanelSession[]
  current: BrowserPanelSession | undefined
  infos: Record<string, BrowserInstanceInfo>
  /** The chat waits for the user's answer (a permission or a sign-in it asked for). */
  waitingForUser: boolean
  onSelect: (session: BrowserPanelSession) => void
  onClose: (session: BrowserPanelSession) => void
  onTakeOver: (session: BrowserPanelSession) => void
  onGiveBack: (session: BrowserPanelSession) => void
  onPause: (session: BrowserPanelSession) => void
  onStep: (session: BrowserPanelSession) => void
  onResume: (session: BrowserPanelSession) => void
  /** The person as the workspace's runner knows them (the web app, WEB-08): another member's takeover is theirs. */
  memberId?: string
}

/** The call Pause holds, as the status line names it: "click in the browser (@e5)". */
export function useHeldActionLabel() {
  const { t } = useTranslation()
  return (held: { command: string; target?: string }): string => {
    const action = t(`browser.actions.${held.command}`, { defaultValue: held.command })
    return held.target ? `${action} (${held.target})` : action
  }
}

/**
 * BRW-13: the status of a session in a browser window of its own, as the Browser panel's row says
 * it. The panel's own browsing is only "In a browser window."; one of the agent's sessions says who
 * drives it there: nothing running (touch the window to take over), the agent working, or the user
 * with control (and the call the agent waits to make). Pause, a request and a chat question keep
 * the session bar's words.
 */
export function useInWindowStatusText() {
  const { t } = useTranslation()
  const heldLabel = useHeldActionLabel()
  return (args: { isTask: boolean; info: BrowserInstanceInfo | undefined; waitingForUser: boolean }): { text: string; driver: 'yours' | 'user' | 'waiting' | 'agent' | 'idle' } => {
    const { isTask, info, waitingForUser } = args
    if (!isTask || !info) return { text: t('browser.sessions.inWindowOnly'), driver: 'yours' }
    const takeover = info.takeover
    const pause = info.pause
    if (pause?.paused && !takeover) {
      return { text: pause.held ? t('browser.sessions.pausedHolding', { action: heldLabel(pause.held) }) : t('browser.sessions.paused'), driver: 'idle' }
    }
    if (takeover) {
      if (takeover.kind !== 'user') return { text: t('browser.sessions.agentAsksYou'), driver: 'user' }
      return {
        text: takeover.awaiting
          ? t('browser.sessions.inWindowYoursAwaiting', { action: heldLabel(takeover.awaiting) })
          : t('browser.sessions.inWindowYours'),
        driver: 'user',
      }
    }
    if (waitingForUser) return { text: t('browser.sessions.agentWaiting'), driver: 'waiting' }
    return info.agentControlActive
      ? { text: t('browser.sessions.inWindowWorking'), driver: 'agent' }
      : { text: t('browser.sessions.inWindowIdle'), driver: 'idle' }
  }
}

export function BrowserSessionBar({ sessions, current, infos, waitingForUser, onSelect, onClose, onTakeOver, onGiveBack, onPause, onStep, onResume, memberId }: BrowserSessionBarProps) {
  const { t } = useTranslation()
  const heldLabel = useHeldActionLabel()
  // A viewer watches the agent's sessions; Take over, Pause and Close are an editor's (RUN-10)
  const mayAct = useRoleAllows(RPC_CHANNELS.browserPane.TAKEOVER)
  if (!current) return null

  const label = (session: BrowserPanelSession) => {
    if (session.name === null) return t('browser.sessions.yours')
    const task = t('browser.sessions.task')
    return session.name === DEFAULT_BROWSER_SESSION ? task : `${task} · ${session.name}`
  }

  const info = current.instanceId ? infos[current.instanceId] : undefined
  const isTask = current.name !== null
  const takeover = isTask ? info?.takeover : undefined
  // In the cloud, another member has it (RUN-14): theirs to give back
  const otherHolder = memberId !== undefined && takeover?.holder && takeover.holder.sub !== memberId ? takeover.holder : null
  // ...and until a member takes what the agent asked for, nobody has it: the banner under this row offers Take over
  const unanswered = memberId !== undefined && !!takeover && !takeover.holder
  const driver = !isTask ? null : otherHolder ? 'member' : unanswered ? 'waiting' : takeover ? 'user' : waitingForUser ? 'waiting' : info?.agentControlActive ? 'agent' : 'idle'
  const pause = isTask ? info?.pause : undefined
  const paused = !!pause?.paused
  const status = paused && !takeover
    ? (pause?.held ? t('browser.sessions.pausedHolding', { action: heldLabel(pause.held) }) : t('browser.sessions.paused'))
    : otherHolder
    ? t('cloud.browser.holder', { name: otherHolder.name.trim() || t('cloud.browser.anotherMember') })
    : unanswered
    ? t('browser.sessions.agentWaitsForSomeone')
    : driver === 'user'
    ? (takeover?.kind === 'user'
      // The agent's next call waits for Give back: named, as Pause names its held one
      ? (takeover.awaiting ? t('browser.sessions.youDriveAwaiting', { action: heldLabel(takeover.awaiting) }) : t('browser.sessions.youDrive'))
      : t('browser.sessions.agentAsksYou'))
    : driver === 'waiting'
    ? t('browser.sessions.agentWaiting')
    : driver === 'agent'
      ? t('browser.sessions.agentWorking')
      : driver === 'idle'
        ? t('browser.sessions.agentIdle')
        : null
  const mocked = isTask ? info?.mocked : undefined

  return (
    <div
      data-browser-session-bar=""
      data-driver={driver ?? 'yours'}
      data-paused={paused ? 'true' : undefined}
      className={cn(
        // In a narrow panel the buttons wrap under the status rather than squeezing it out
        'flex min-h-9 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-subtle px-3 py-1 text-[0.8125rem]',
        driver === 'agent' && 'bg-accent-tint',
        driver === 'waiting' && 'bg-info-tint',
        driver === 'user' && 'bg-success-tint',
        driver === 'member' && 'bg-fill-hover',
        paused && !takeover && 'bg-info-tint',
      )}
    >
      {sessions.length > 1 ? (
        <select
          aria-label={t('browser.sessions.choose')}
          value={current.key}
          onChange={(e) => {
            const next = sessions.find(s => s.key === e.target.value)
            if (next) onSelect(next)
          }}
          className="h-7 max-w-[45%] shrink-0 truncate pointer-coarse:h-11 items-center rounded-md border border-[color:var(--border-control)] bg-background px-1.5 text-[0.8125rem] text-foreground"
        >
          {sessions.map(session => (
            <option key={session.key} value={session.key}>{label(session)}</option>
          ))}
        </select>
      ) : (
        <span className="shrink-0 truncate font-medium text-foreground" title={label(current)}>{label(current)}</span>
      )}

      {isTask && info?.anySite && (
        <span title={t('browser.sessions.anySiteHint')} data-any-site="true" className="shrink-0 rounded bg-info-tint px-1.5 py-0.5 text-[0.75rem] text-info">
          {t('browser.sessions.anySite')}
        </span>
      )}
      {mocked && (
        <span
          data-mocked="true"
          title={t('browser.sessions.mockedHint', {
            what: [...mocked.routes, ...(mocked.offline ? [t('browser.sessions.mockedOffline')] : [])].join('; '),
          })}
          className="shrink-0 rounded bg-info-tint px-1.5 py-0.5 text-[0.75rem] text-info"
        >
          {t('browser.sessions.mocked')}
        </span>
      )}

      {info?.device && (
        <span
          data-browser-device={info.device}
          title={t(`browser.sessions.device.${info.device}Hint`)}
          className="shrink-0 rounded bg-fill-hover px-1.5 py-0.5 text-[0.75rem] text-secondary"
        >
          {t(`browser.sessions.device.${info.device}`)}
        </span>
      )}
      {info?.media && Object.keys(info.media).length > 0 && (
        <span
          data-browser-media=""
          title={t('browser.sessions.mediaHint', { what: describeBrowserMediaState(info.media) })}
          className="shrink-0 rounded bg-fill-hover px-1.5 py-0.5 text-[0.75rem] text-secondary"
        >
          {info.media.colorScheme === 'dark' ? t('browser.sessions.mediaDark') : info.media.colorScheme === 'light' ? t('browser.sessions.mediaLight') : t('browser.sessions.media')}
        </span>
      )}
      {info?.offline && (
        <span data-browser-offline="" title={t('browser.sessions.offlineHint')} className="shrink-0 rounded bg-info-tint px-1.5 py-0.5 text-[0.75rem] text-info">
          {t('browser.sessions.offline')}
        </span>
      )}

      <span
        role="status"
        className={cn(
          'min-w-[12rem] flex-1 truncate text-secondary',
          // Paused: the line naming the held call gets a row of its own under Step and Resume
          paused && !takeover && 'order-last basis-full pb-0.5 text-foreground',
        )}
        title={status ?? undefined}
      >
        {status}
      </span>

      {/* The session's actions are one group: always on one line together, at the right of the
          status, and moving under it as one when the panel is narrow */}
      {isTask && current.instanceId && mayAct && (
        <div data-browser-session-actions="" className="ml-auto flex shrink-0 items-center gap-0.5">
          {paused ? (
            <>
              <button
                type="button"
                title={t('browser.sessions.stepHint')}
                onClick={() => onStep(current)}
                className="flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-secondary transition-[background-color,color] duration-micro hover:bg-fill-hover hover:text-foreground"
              >
                <StepForward className="size-3.5" aria-hidden="true" />
                {t('browser.sessions.step')}
              </button>
              <button
                type="button"
                title={t('browser.sessions.resumeHint')}
                onClick={() => onResume(current)}
                className="flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-secondary transition-[background-color,color] duration-micro hover:bg-fill-hover hover:text-foreground"
              >
                <Play className="size-3.5" aria-hidden="true" />
                {t('browser.sessions.resume')}
              </button>
            </>
          ) : (
            <button
              type="button"
              title={t('browser.sessions.pauseHint')}
              onClick={() => onPause(current)}
              className="flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-secondary transition-[background-color,color] duration-micro hover:bg-fill-hover hover:text-foreground"
            >
              <Pause className="size-3.5" aria-hidden="true" />
              {t('browser.sessions.pause')}
            </button>
          )}

          {otherHolder || unanswered ? null : takeover ? (
            <button
              type="button"
              onClick={() => onGiveBack(current)}
              className="state-overlay flex h-7 shrink-0 items-center rounded-md bg-accent-solid px-2.5 font-medium text-on-accent"
            >
              {t('browser.sessions.giveBack')}
            </button>
          ) : (
            <button
              type="button"
              title={t('browser.sessions.takeOverHint')}
              onClick={() => onTakeOver(current)}
              className="flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-secondary transition-[background-color,color] duration-micro hover:bg-fill-hover hover:text-foreground"
            >
              <Hand className="size-3.5" aria-hidden="true" />
              {t('browser.sessions.takeOver')}
            </button>
          )}

          {/* "Close", named in full for screen readers and on hover */}
          <button
            type="button"
            aria-label={t('browser.sessions.close')}
            title={t('browser.sessions.close')}
            onClick={() => onClose(current)}
            className="flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-secondary transition-[background-color,color] duration-micro hover:bg-fill-hover hover:text-foreground"
          >
            <X className="size-3.5" aria-hidden="true" />
            {t('browser.sessions.closeShort')}
          </button>
        </div>
      )}
    </div>
  )
}
