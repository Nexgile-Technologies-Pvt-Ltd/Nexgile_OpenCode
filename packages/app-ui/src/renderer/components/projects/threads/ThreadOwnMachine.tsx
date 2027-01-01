/**
 * Threads that work on machines of their own (MCH-2, issue #2327), on the pages of their workstream:
 *
 * - `WorksOnSelect`: where threads work, with the sizes that the organisation's plan has. In the workstream's settings (**Threads work on**),
 *   on each row of a card that offers threads, and in the pane of a thread that did not start.
 * - `ThreadMachineLine`: on a thread's card and row: its size, the port of its app and for how long it works; or that it waits, sleeps or is gone.
 * - `ThreadRunsApp`: in the pane, the app that runs on the thread's machine, with **Open** and its last words.
 * - `ThreadMemoryNotes`: what the thread wants to remember. It is written into the workstream's memory only when a person says so.
 *
 * All of it is drawn only where the platform has machines for threads (`ProjectThreadsState.machines`), or for a thread that has one already.
 */
import * as React from 'react'
import { createContext, useContext, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Brain, Cpu } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { ProjectSettingsBlock } from '@/components/projects/ProjectSettingsBlock'
import { SettingsMenuSelect, type SettingsMenuSelectOption } from '@/components/settings/SettingsMenuSelect'
import { useRoleAllows } from '@/host'
import { cn } from '@/lib/utils'
import {
  mayChooseMachine, mayWorkHere, threadMachineState, threadWorksOn,
  type ThreadMachinesOffer, type ThreadMachineSize, type ThreadWorksOn,
} from '@nexgile/shared/threads/machines'
import { threadState } from '@nexgile/shared/threads/state'
import type { PlannedThread, ThreadRecord } from '@nexgile/shared/threads/types'
import { wantsWorktree } from '@nexgile/shared/threads/worktrees'
import { hostNow } from '@nexgile/ui/host-clock'
import { ThreadAppsContext, useOpenThreadApp } from './ThreadApp'

type T = ReturnType<typeof useTranslation>['t']

/** What the pages of one workstream know: what the platform has, and where its threads work when nobody says otherwise for one. */
export interface ThreadMachinesValue { offer: ThreadMachinesOffer; worksOn: ThreadWorksOn }
export const ThreadMachinesContext = createContext<ThreadMachinesValue | null>(null)

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error))

// ─── Where threads work ─────────────────────────────────────────────────────

const HERE = 'workspace'
const sizeName = (size: ThreadMachineSize, t: T): string => t(`threads.machine.size.${size}`)

/** The size that a machine gets when nobody names one. */
const usualSize = ({ ownSize, sizes }: ThreadMachinesOffer): ThreadMachineSize => (ownSize && sizes.some(({ size }) => size === ownSize) ? ownSize : sizes[0]?.size ?? 'small')

/** The choices, with the chosen one also when the plan has its size no more. */
export function worksOnOptions(offer: ThreadMachinesOffer, value: ThreadWorksOn, t: T): SettingsMenuSelectOption[] {
  const own = offer.sizes.map(({ size, cpus, memoryMiB }) => ({
    value: size as string, label: t('threads.worksOn.own', { size: sizeName(size, t) }), description: t('threads.worksOn.has', { count: cpus, memory: Math.round(memoryMiB / 1024) }),
  }))
  const gone = value.own && value.size && !offer.sizes.some(({ size }) => size === value.size) ? value.size : undefined
  return [
    { value: HERE, label: t('threads.worksOn.here'), description: t('threads.worksOn.hereHint') },
    ...own,
    ...(gone ? [{ value: gone, label: t('threads.worksOn.own', { size: sizeName(gone, t) }), description: t('threads.worksOn.notInPlan') }] : []),
  ]
}

export function WorksOnSelect({ offer, value, onChange, label, disabled, className }: {
  offer: ThreadMachinesOffer
  value: ThreadWorksOn
  onChange: (next: ThreadWorksOn) => void
  /** What is chosen here, for whoever hears the page. */
  label: string
  disabled?: boolean
  className?: string
}) {
  const { t } = useTranslation()
  return (
    <SettingsMenuSelect
      aria-label={label}
      value={value.own ? value.size ?? usualSize(offer) : HERE}
      options={worksOnOptions(offer, value, t)}
      disabled={disabled}
      className={className}
      menuWidth={300}
      onValueChange={(next) => { onChange(next === HERE ? { own: false } : { own: true, size: next as ThreadMachineSize }) }}
    />
  )
}

/** A row of a card that offers threads: where that thread will work, changed there until it starts. */
export function PlannedWorksOn({ thread: { title, mode }, value, onChange, disabled }: { thread: Pick<PlannedThread, 'title' | 'mode'>; value: ThreadWorksOn | undefined; onChange?: (next: ThreadWorksOn) => void; disabled?: boolean }) {
  const { t } = useTranslation()
  const machines = useContext(ThreadMachinesContext)
  const mayChoose = useRoleAllows('threads:cardAction', [undefined, undefined, undefined, { action: 'start' }])
  // One that answers only has no branch, and reads the folder of the workspace
  if (!machines || mode === 'chat') return null
  const now = value ?? machines.worksOn
  if (onChange && mayChoose) {
    return (
      <div className="pt-1" data-testid="card-works-on">
        <WorksOnSelect offer={machines.offer} value={now} onChange={onChange} label={t('threads.worksOn.of', { title })} disabled={disabled} />
      </div>
    )
  }
  // What everybody gets needs no word
  return value ? <div className="text-label-sm text-tertiary" data-testid="card-works-on">{value.own ? t('threads.worksOn.own', { size: sizeName(value.size ?? usualSize(machines.offer), t) }) : t('threads.worksOn.here')}</div> : null
}

/** In the pane of a thread that did not start: where it will work. One that waits for its machine may still work on the workspace's. */
export function ThreadWorksOn({ thread, workspaceId, projectSlug, readOnly }: { thread: ThreadRecord; workspaceId: string; projectSlug: string; readOnly?: boolean }) {
  const { t } = useTranslation()
  const labelId = useId()
  const machines = useContext(ThreadMachinesContext)
  const mayChange = useRoleAllows('threads:setThreadMachine') && !readOnly
  // What was chosen stands there while it is on its way, and goes back when it was not taken. The select stays enabled: it has the focus
  const [asked, setAsked] = useState<ThreadWorksOn>()
  const comesHome = mayWorkHere(thread)
  if (!mayChange || !(comesHome || (machines && mayChooseMachine(thread) && wantsWorktree(thread) && !thread.movedFromChat))) return null
  const set = async (next: ThreadWorksOn) => {
    if (asked) return
    setAsked(next)
    try {
      await window.electronAPI.threads.setThreadMachine(workspaceId, projectSlug, thread.id, next)
    } catch (error) {
      toast.error(t('threads.worksOn.failed'), { description: errorText(error) })
    } finally {
      setAsked(undefined)
    }
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-label" data-testid="thread-works-on">
      {comesHome ? (
        <Button size="sm" variant="secondary" disabled={!!asked} onClick={() => void set({ own: false })} data-testid="thread-works-here">{t('threads.worksOn.useHere')}</Button>
      ) : (
        <>
          <span id={labelId} className="text-secondary">{t('threads.worksOn.label')}</span>
          <WorksOnSelect offer={machines!.offer} value={asked ?? threadWorksOn(thread, machines!.worksOn)} onChange={(next) => void set(next)} label={t('threads.worksOn.label')} />
          <span role="status" className="text-tertiary">{asked ? t('common.saving') : ''}</span>
        </>
      )}
    </div>
  )
}

/** MCH-2: **Threads work on**: this workspace's machine, or one of their own. Shown where the platform has such machines, or a workstream still asks for one. */
export function ThreadsWorkOnSetting({ machines, value, onSave }: { machines: ThreadMachinesOffer | undefined; value: ThreadWorksOn; onSave: (next: ThreadWorksOn) => Promise<boolean> }) {
  const { t } = useTranslation()
  // What was chosen stands there while it is on its way, and goes back when it was not taken
  const [asked, setAsked] = useState<ThreadWorksOn>()
  if (!machines && !value.own) return null
  const label = t('projectSettings.worksOn.label')
  const count = machines?.max
  const shown = asked ?? value
  const choose = async (next: ThreadWorksOn) => {
    if (asked) return
    setAsked(next)
    try { await onSave(next) } finally { setAsked(undefined) }
  }
  return (
    <ProjectSettingsBlock label={label} hint={machines ? t('projectSettings.worksOn.hint') : t('projectSettings.worksOn.off')} testId="project-settings-works-on">
      <div className="space-y-1.5" aria-busy={!!asked || undefined}>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <WorksOnSelect offer={machines ?? { max: null, sizes: [] }} value={shown} onChange={(next) => { void choose(next) }} label={label} />
          <span role="status" className="text-label-sm text-tertiary">{asked ? t('common.saving') : ''}</span>
        </div>
        {machines && shown.own && count != null && <div className="text-label-sm text-tertiary" data-testid="project-settings-works-on-most">{t('projectSettings.atOnce.machines', { count })}</div>}
      </div>
    </ProjectSettingsBlock>
  )
}

// ─── The machine of a thread, in a line ─────────────────────────────────────

const MINUTE = 60_000

/** For how long, in one unit: "2 min", "3 hr", "2 days"; nothing under a minute. */
export function forHowLong(ms: number, locale: string): string | undefined {
  const minutes = Math.floor(ms / MINUTE)
  if (!(minutes >= 1)) return undefined
  const [value, unit] = minutes < 60 ? [minutes, 'minute'] as const : minutes < 48 * 60 ? [Math.floor(minutes / 60), 'hour'] as const : [Math.floor(minutes / 1_440), 'day'] as const
  return new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'short' }).format(value)
}

/** What a thread's card says of its machine. */
export function machineWords(thread: ThreadRecord, t: T, { port, forLong }: { port?: number; forLong?: string } = {}): string[] {
  const state = threadMachineState(thread)
  const { machine } = thread
  if (!state || !machine) return []
  const size = machine.size ? [sizeName(machine.size, t)] : []
  const pullRequest = thread.pr ? [t('threads.machine.pullRequest', { number: thread.pr.number })] : []
  switch (state) {
    case 'line': {
      const { running, max, place } = machine.line!
      const busy = max === null ? t('threads.machine.allWork') : t('threads.machine.work', { running, max })
      // The badge of one that did not start says its place already
      return threadState(thread) === 'queued' ? [busy] : [t('threads.state.waitsForMachine', { place }), busy]
    }
    case 'starts': return [...size, t('threads.machine.starts')]
    case 'problem': return [...size, t('threads.machine.problem')]
    case 'asleep': return [...size, t('threads.machine.asleep'), ...pullRequest]
    case 'deleted': return [...size, t('threads.machine.deleted'), ...pullRequest]
    case 'works': return [...size, port ? t('threads.machine.port', { port }) : t('threads.machine.itsOwn'), ...(forLong ? [forLong] : pullRequest)]
  }
}

/** The time since `since`, said again every half minute while it matters. */
function useSince(since: string | undefined): string | undefined {
  const { i18n } = useTranslation()
  const [, again] = useState(0)
  useEffect(() => {
    if (!since) return
    const timer = setInterval(() => again(n => n + 1), 30_000)
    return () => clearInterval(timer)
  }, [since])
  return since ? forHowLong(hostNow() - Date.parse(since), i18n.resolvedLanguage ?? 'en') : undefined
}

export function ThreadMachineLine({ thread, className }: { thread: ThreadRecord; className?: string }) {
  const { t } = useTranslation()
  const app = useContext(ThreadAppsContext)?.apps.get(thread.id)
  const forLong = useSince(thread.running && !thread.resolvedAt && threadMachineState(thread) === 'works' ? thread.machine?.since : undefined)
  const words = machineWords(thread, t, { ...(app?.running ? { port: app.port } : {}), ...(forLong ? { forLong } : {}) })
  if (!words.length) return null
  const isProblem = threadMachineState(thread) === 'problem'
  return (
    <div className={cn('flex min-w-0 items-center gap-1.5 text-label-sm tabular-nums', isProblem ? 'text-destructive' : 'text-secondary', className)} data-testid="thread-machine-line" data-machine={threadMachineState(thread)}>
      <Cpu className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 wrap-anywhere">{words.join(' · ')}</span>
    </div>
  )
}

// ─── Its app ────────────────────────────────────────────────────────────────

/** How much of the app's output the pane shows; all of it is behind **Output** on the card. */
const APP_LINES = 6

export function lastLines(output: string, count: number): string {
  return output.trimEnd().split('\n').slice(-count).join('\n')
}

export function ThreadRunsApp({ thread }: { thread: ThreadRecord }) {
  const { t } = useTranslation()
  const openApp = useOpenThreadApp(thread.id)
  const titleId = useId()
  const app = useContext(ThreadAppsContext)?.apps.get(thread.id)
  if (!thread.machine || thread.resolvedAt || !app?.running) return null
  const output = lastLines(app.output ?? '', APP_LINES)
  return (
    <section aria-labelledby={titleId} className="flex min-w-0 shrink-0 flex-col gap-2 rounded-lg border border-border bg-background px-3 py-2.5 text-label-sm" data-testid="thread-runs-app" data-port={app.port}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <h3 id={titleId} className="min-w-0 flex-1 whitespace-nowrap text-label font-semibold">{t('threads.app.runs')}</h3>
        <span className="rounded-full px-2 py-0.5 tabular-nums inset-ring inset-ring-border" data-testid="thread-runs-app-port">{t('threads.app.port', { port: app.port })}</span>
        <Button size="sm" variant="secondary" onClick={event => openApp(`http://localhost:${app.port}`, event.ctrlKey || event.metaKey)} data-testid="thread-runs-app-open">{t('threads.app.open')}</Button>
      </div>
      {output && (
        // A terminal is dark in both themes
        <div className="dark rounded-md">
          <pre tabIndex={0} aria-label={t('threads.app.output')} className="max-h-32 overflow-auto rounded-md bg-background px-3 py-2 font-mono text-[0.75rem] leading-5 whitespace-pre-wrap wrap-anywhere text-foreground">{output}</pre>
        </div>
      )}
    </section>
  )
}

// ─── What it wants to remember ──────────────────────────────────────────────

export function ThreadMemoryNotes({ thread, workspaceId, projectSlug, readOnly }: { thread: ThreadRecord; workspaceId: string; projectSlug: string; readOnly?: boolean }) {
  const { t } = useTranslation()
  const titleId = useId()
  const mayAnswer = useRoleAllows('threads:answerMemoryNote') && !readOnly
  const [busy, setBusy] = useState<string | null>(null)
  const notes = thread.wantsToRemember ?? []
  if (!notes.length) return null
  const answer = async (noteId: string, isKept: boolean) => {
    if (busy) return
    setBusy(noteId)
    try {
      await window.electronAPI.threads.answerMemoryNote(workspaceId, projectSlug, thread.id, noteId, isKept)
    } catch (error) {
      toast.error(t('threads.remember.failed'), { description: errorText(error) })
    } finally {
      setBusy(null)
    }
  }
  return (
    <section aria-labelledby={titleId} className="shrink-0 space-y-2 rounded-lg border border-border bg-background px-3 py-2.5 text-label" data-testid="thread-memory-notes">
      <h3 id={titleId} className="flex items-center gap-2 text-label font-semibold"><Brain className="size-4 shrink-0 text-secondary" aria-hidden="true" />{t('threads.remember.title')}</h3>
      <ul className="space-y-2">
        {notes.map(note => (
          <li key={note.id} className="flex min-w-0 flex-wrap items-start gap-2" data-note-id={note.id}>
            <p className="min-w-40 flex-1 whitespace-pre-wrap wrap-anywhere">{note.text}</p>
            {mayAnswer && (
              <span className="flex shrink-0 gap-1">
                <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => void answer(note.id, true)} data-testid="thread-memory-keep">{t('threads.remember.keep')}</Button>
                <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void answer(note.id, false)} data-testid="thread-memory-drop">{t('threads.remember.drop')}</Button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** The card's word that notes wait for a person, which opens the pane. */
export function ThreadMemoryLine({ thread, onOpen }: { thread: ThreadRecord; onOpen: () => void }) {
  const { t } = useTranslation()
  const count = thread.wantsToRemember?.length ?? 0
  return count > 0 && (
    <button type="button" className="flex items-center gap-1.5 text-left text-label-sm text-secondary hover:underline" onClick={onOpen} data-testid="thread-memory-line">
      <Brain className="size-3.5 shrink-0" aria-hidden="true" />
      {t('threads.remember.waits', { count })}
    </button>
  )
}
