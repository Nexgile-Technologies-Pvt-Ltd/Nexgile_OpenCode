/**
 * "Tidy the memory" (WIS-7, docs/cloud/tidy-memory.md) on the page of a memory: what the last look through the notes found, a yes or a no to each proposal, what
 * was changed in the last 30 days, and the settings. Nothing is shown where nobody looks through notes.
 */
import { useCallback, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2, RotateCcw, Search } from 'lucide-react'
import { toast } from 'sonner'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { TidyAnswer, TidyChoices, TidyView } from '@nexgile/shared/memory/tidy/types'
import { Info_Alert } from '@/components/info'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useRoleAllows } from '@/host'
import { ipcErrorMessage } from '@/lib/ipc-error'
import { cn } from '@/lib/utils'
import { Contradictions, Rows, type Finding, type FindingsProps } from './TidyFindings'
import { useDay } from './note-words'
import { keepWords, keptWords, scopeOf, type TidyMemoryState } from './use-tidy'

interface Props {
  workspaceId: string
  /** The id of the workstream, or `account`. */
  memory: string
  state: TidyMemoryState
  /** The notes are other ones now. */
  onChanged: () => void
}

export function MemoryTidy(props: Props) {
  const { state } = props
  if (state.view === null) return null
  return <Section {...props} />
}

function Section({ workspaceId, memory, state, onChanged }: Props) {
  const { t } = useTranslation()
  const title = useId()
  const day = useDay()
  const { view, error, show, refresh } = state
  const mayDecide = useRoleAllows(RPC_CHANNELS.memory.ANSWER_TIDY)
  // The account memory goes to every chat of the workspace: what is written there is its owner's, as the preferences are
  const mayWritePreferences = useRoleAllows(RPC_CHANNELS.preferences.WRITE)
  const mayWrite = memory !== 'account' || mayWritePreferences
  const [busy, setBusy] = useState<string | null>(null)
  const isRunning = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)

  /** One press, one change: a second one while the first is under way does nothing. */
  const run = useCallback(async (what: string, call: () => Promise<TidyView>, done?: (view: TidyView) => void): Promise<boolean> => {
    if (isRunning.current) return false
    isRunning.current = true
    setBusy(what)
    try {
      const next = await call()
      show(next)
      done?.(next)
      onChanged()
      return true
    } catch (problem) {
      toast.error(t('memoryTidy.notDone'), { description: ipcErrorMessage(problem) })
      // Somebody else may have decided it meanwhile
      await refresh()
      return false
    } finally {
      isRunning.current = false
      setBusy(null)
    }
  }, [show, refresh, onChanged, t])

  const scope = useMemo(() => scopeOf(memory), [memory])
  const undo = useCallback((id: string) => run(id, () => window.electronAPI.undoMemoryTidy(workspaceId, scope, id), () => toast.success(t('memoryTidy.undone'))), [run, workspaceId, scope, t])
  const answer = useCallback(async (finding: Finding, what: TidyAnswer, text?: string) => {
    const isDone = await run(finding.id, () => window.electronAPI.answerMemoryTidy(workspaceId, scope, finding.id, what, text), (next) => {
      const change = what === 'keep' ? undefined : next.changes[0]
      toast.success(t(what === 'keep' ? 'memoryTidy.kept' : what === 'delete' || what === 'keep_newer' ? 'memoryTidy.deleted' : 'memoryTidy.written'), change ? { action: { label: t('memoryTidy.undo'), onClick: () => void undo(change.id) } } : undefined)
      // The card or the row that was pressed may be gone, and nothing stands in its place
      requestAnimationFrame(() => { if (!document.activeElement || document.activeElement === document.body) heading.current?.focus() })
    })
    if (isDone) keepWords(workspaceId, memory, null)
    return isDone
  }, [run, undo, workspaceId, scope, memory, t])
  const typed = useMemo<FindingsProps['typed']>(() => ({
    get: (id) => { const kept = keptWords(workspaceId, memory); return kept?.id === id ? kept.text : undefined },
    set: (id, text) => keepWords(workspaceId, memory, text === null ? null : { id, text }),
  }), [workspaceId, memory])

  const look = view?.look
  const says = !view ? '' : [t('memoryTidy.notes', { count: view.count }), look ? t('memoryTidy.lookedAt', { day: day(look.at) }) : t('memoryTidy.neverLooked')].join(', ')
  const isAsking = view?.isLooking === true && look?.model === 'asking'
  const contradictions = view?.findings.filter(({ kind }) => kind === 'contradiction') ?? []
  const others = view?.findings.filter(({ kind }) => kind !== 'contradiction') ?? []
  const shared = view && { about: view.about, mayDecide, mayWrite, busy, onAnswer: answer, typed }

  return (
    <section aria-labelledby={title} className="space-y-3" data-testid="memory-tidy" data-tidy-looking={view?.isLooking ? 'yes' : 'no'}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h3 ref={heading} id={title} tabIndex={-1} className="text-label-sm font-semibold text-secondary">{t('memoryTidy.title')}</h3>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="text-label-sm text-secondary" data-testid="tidy-says">{says}</span>
          {view && mayDecide && (
            <Button size="md" variant="secondary" aria-disabled={view.isLooking || busy !== null} disabled={view.count === 0} onClick={() => { if (!view.isLooking) void run('look', () => window.electronAPI.lookMemoryTidy(workspaceId, scope)) }} data-testid="tidy-look">
              {view.isLooking ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <Search className="size-3.5" aria-hidden="true" />}
              {t(view.isLooking ? 'memoryTidy.looking' : look ? 'memoryTidy.lookAgain' : 'memoryTidy.lookNow')}
            </Button>
          )}
        </div>
      </div>

      {error !== null && (
        <Info_Alert variant="error" role="alert" data-testid="tidy-not-read">
          <Info_Alert.Description>{t('memoryTidy.notRead', { reason: ipcErrorMessage(error) })}</Info_Alert.Description>
          <Button size="sm" variant="secondary" className="mt-2" onClick={() => void refresh()}>{t('memoryTidy.tryAgain')}</Button>
        </Info_Alert>
      )}
      {!view && error === null && <p role="status" className="flex items-center gap-2 text-label text-tertiary"><Loader2 className="size-4 animate-spin" aria-hidden="true" />{t('memoryTidy.loading')}</p>}

      {view && shared && (
        <>
          {contradictions.length > 0 && <Contradictions {...shared} findings={contradictions} />}
          {(others.length > 0 || contradictions.length > 0) && <Rows {...shared} findings={others} end={t('memoryTidy.noChange')} />}
          {view.findings.length === 0 && (
            <p role="status" className="rounded-lg bg-raised px-4 py-5 text-label text-secondary shadow-elev-1" data-testid="tidy-nothing">
              {t(view.count === 0 ? 'memoryTidy.noNotes' : view.isLooking ? 'memoryTidy.looksNow' : look ? 'memoryTidy.nothing' : 'memoryTidy.first')}
            </p>
          )}
          <Told view={view} isAsking={isAsking} isOwners={mayDecide && !mayWrite && others.some(({ kind }) => kind === 'twice' || kind === 'order')} />
          <Changes view={view} mayDecide={mayDecide} busy={busy} onUndo={undo} />
          <Settings view={view} mayDecide={mayDecide} isBusy={busy !== null} isAccount={memory === 'account'} onSet={(settings) => void run('settings', () => window.electronAPI.setMemoryTidy(workspaceId, scope, settings))} />
        </>
      )}
    </section>
  )
}

/** What the look could not do, and why. */
function Told({ view, isAsking, isOwners }: { view: TidyView; isAsking: boolean; isOwners: boolean }) {
  const { t } = useTranslation()
  const { look } = view
  if (!look) return null
  const lines = [
    isAsking ? t('memoryTidy.model.asking')
      : look.model === 'none' ? t('memoryTidy.model.none')
      : look.model !== 'failed' ? ''
      : t({
          busy: 'memoryTidy.model.busy' as const, slow: 'memoryTidy.model.slow' as const, shape: 'memoryTidy.model.shape' as const,
          budget: 'memoryTidy.model.budget' as const, ended: 'memoryTidy.model.ended' as const, away: 'memoryTidy.model.away' as const,
        }[look.trouble ?? 'away']),
    look.isRepository ? '' : t('memoryTidy.noRepository'),
    isOwners ? t('memoryTidy.owners') : '',
  ].filter(Boolean)
  return lines.length === 0 ? null : (
    <div role="status" className="space-y-1 text-label-sm text-secondary" data-testid="tidy-told">{lines.map(line => <p key={line}>{line}</p>)}</div>
  )
}

function Changes({ view, mayDecide, busy, onUndo }: { view: TidyView; mayDecide: boolean; busy: string | null; onUndo: (id: string) => Promise<boolean> }) {
  const { t } = useTranslation()
  const day = useDay()
  const [isOpen, setIsOpen] = useState(false)
  const list = useId()
  const { changes } = view
  if (changes.length === 0) return null
  return (
    <div className="rounded-lg bg-raised shadow-elev-1" data-testid="tidy-changes">
      <button type="button" aria-expanded={isOpen} aria-controls={list} className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-4 py-2.5 text-start text-label font-medium text-foreground hover:bg-fill-hover" onClick={() => setIsOpen(before => !before)}>
        {t('memoryTidy.changes')}
        <span className="text-label-sm font-normal text-secondary tabular-nums">{changes.length}</span>
      </button>
      <ul id={list} hidden={!isOpen} className="divide-y divide-separator border-t border-separator px-4">
        {isOpen && changes.map(change => (
          <li key={change.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 py-3" data-tidy-change={change.answer}>
            <div className="min-w-0 flex-1 basis-56 space-y-1 text-label text-foreground wrap-anywhere">
              {change.out.map((text, index) => <p key={index} dir="auto" className={cn('whitespace-pre-wrap', !change.undone && 'text-secondary line-through')}>{text}</p>)}
              {change.put !== undefined && <p dir="auto" className={cn('whitespace-pre-wrap', change.undone && 'text-secondary line-through')}>{change.put}</p>}
              <p className="text-label-sm text-secondary">
                {change.undone
                  ? t(change.undone.by ? 'memoryTidy.undoneBy' : 'memoryTidy.undoneOn', { name: change.undone.by?.name ?? '', day: day(change.undone.at) })
                  : t(change.by ? 'memoryTidy.changedBy' : 'memoryTidy.changedOn', { name: change.by?.name ?? '', day: day(change.at), until: day(change.until) })}
              </p>
            </div>
            {mayDecide && !change.undone && (
              <Button variant="secondary" size="md" aria-disabled={busy !== null} onClick={() => void onUndo(change.id)}><RotateCcw className="size-3.5" aria-hidden="true" />{t('memoryTidy.undo')}</Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

function Settings({ view, mayDecide, isBusy, isAccount, onSet }: { view: TidyView; mayDecide: boolean; isBusy: boolean; isAccount: boolean; onSet: (settings: TidyChoices) => void }) {
  const { t } = useTranslation()
  const { settings } = view
  const one = (key: keyof TidyChoices, name: string, text: string) => (
    <label key={key} className={cn('flex min-h-11 items-start gap-3 px-4 py-3', mayDecide && 'cursor-pointer')}>
      <span className="min-w-0 flex-1">
        <span className="block text-label font-medium text-foreground">{name}</span>
        <span className="mt-0.5 block text-label-sm text-secondary">{text}</span>
      </span>
      <Switch aria-label={name} checked={settings[key]} disabled={!mayDecide || isBusy} onCheckedChange={(isOn) => onSet({ [key]: isOn })} />
    </label>
  )
  return (
    <div className="divide-y divide-separator rounded-lg bg-raised shadow-elev-1" data-testid="tidy-settings">
      {one('isWeekly', t('memoryTidy.weekly'), settings.isWeekly && settings.weeklyFor ? t('memoryTidy.weeklyFor', { name: settings.weeklyFor.name }) : t('memoryTidy.weeklyText'))}
      {one('asksModel', t('memoryTidy.asksModel'), t('memoryTidy.asksModelText'))}
      {!isAccount && one('removesDeadLines', t('memoryTidy.removesDeadLines'), t('memoryTidy.removesDeadLinesText'))}
    </div>
  )
}
