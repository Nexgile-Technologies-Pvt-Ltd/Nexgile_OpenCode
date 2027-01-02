/**
 * THR-08 (issue #149): the coordinator's cards in the project chat, as the Coding Agent's
 * `SuggestedThreadsCard`, `PlanCard` and `DecisionCard`:
 *
 * - **Suggested threads** (Start threads = Propose first): a row per thread with its task; the
 *   start arrow starts that thread and the row then says Started; **Start all** starts the ones
 *   left; **Dismiss** starts nothing. A start that fails says why, and the arrows stay.
 * - **Plan** for a big ask: the threads in the order they start, "Waits for …" and each one's Done
 *   when lines. **Edit** changes titles, tasks and Done when lines or takes a thread off the plan
 *   (the waits on it go too); **Done editing** keeps the plan as edited on the card (it shows so
 *   after a reload, and "go" in the chat starts it so); **Start** starts the plan as shown; **Dismiss**.
 * - **Decision**: one question, two to four options, one **Recommended**. The card then shows what
 *   the person chose and when; an option chosen for a thread also goes to that thread.
 * - THR-03 **Project instructions**: the whole new text the coordinator proposes; **Save** writes it,
 *   **Dismiss** leaves the instructions as they were.
 * - THR-03 **Remove folder**: the folder and the threads still working there; **Remove** takes it
 *   off the project (no thread is stopped), **Dismiss** keeps it.
 * - THR-24 **Setup recommendations**: a folder, threads, scheduled tasks, the setup and run commands
 *   and `.worktreeinclude` lines, each with a switch; **Update setup** applies the ones left on.
 *
 * What the person does is recorded on the server (`threads:cardAction`); the cards read it back
 * from the chat's `decision` entries.
 */

import * as React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowRight, ArrowUp, Check, ClipboardList, FileText, FolderMinus, HelpCircle, ListChecks, Pencil, Save, Settings2, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Info_Badge } from '@/components/info'
import { Button, IconButton } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { WaitsForOthers } from '@/components/WaitsForOthers'
import { useRoleCheck } from '@/host'
import { cn } from '@/lib/utils'
import {
  cardOutcome,
  planEdited,
  planThreadsNow,
  startablePlan,
  suggestionsStatus,
  type CardAction,
  type CardDecision,
  type DecisionCard,
  type FolderRemovalCard,
  type InstructionsCard,
  type PlanCard,
  type SetupCard,
  type SuggestedThreadsCard,
} from '@nexgile/shared/threads/cards'
import { setupItemSummary, setupStatus } from '@nexgile/shared/threads/setup'
import type { PlannedThread, ThreadRecord } from '@nexgile/shared/threads/types'
import { editedStack, filesNamed } from '@nexgile/shared/threads/stack-parts'
import { scheduleToolTiming } from '@nexgile/shared/threads/scheduled-tasks'
import type { SetupItem } from '@nexgile/shared/threads/types'
import { usd } from '@nexgile/shared/threads/waits'
import { localTimeZone } from '@nexgile/shared/utils/time-zone'
import type { ThreadWorksOn } from '@nexgile/shared/threads/machines'
import { describeSchedule, foreignZone } from '../schedule-view'
import { scheduleInWords, useDateTimeFormat } from '../schedule-words'
import { TextWithCode } from './TextWithCode'
import { PlannedWorksOn } from './ThreadOwnMachine'
import { PartNumber, StackHeading, StackSizeText, StackSource } from './StackCard'
import { useUnchangedSince } from '@/hooks/useTypedOn'

interface CardProps<C> {
  card: C
  decisions: readonly CardDecision[]
  threads: ReadonlyMap<string, ThreadRecord>
  onAction: (cardId: string, action: CardAction) => Promise<boolean>
}

/** When the person acted, in their language. */
function useWhen(): (at: string) => string {
  const { i18n } = useTranslation()
  return (at) => {
    try {
      return new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(at))
    } catch {
      return at
    }
  }
}

/** Runs a card action, at most one at a time per card, with the error it ended with (shown on the card); and whether the person's own roles allow it. */
function useCardAction(cardId: string, onAction: CardProps<unknown>['onAction']) {
  const [busy, setBusy] = useState(false)
  const allows = useRoleCheck()
  const may = (action: CardAction['action']): boolean => allows('threads:cardAction', [undefined, undefined, cardId, { action }])
  const run = async (action: CardAction): Promise<boolean> => {
    if (busy) return false
    setBusy(true)
    try {
      return await onAction(cardId, action)
    } finally {
      setBusy(false)
    }
  }
  return { busy, run, may }
}

function CardFrame({ kind, icon, title, children, testId, entryId }: { kind: string; icon: React.ReactNode; title: string; children: React.ReactNode; testId: string; entryId?: string }) {
  return (
    <li className="space-y-2 rounded-md px-3 py-2.5 text-label inset-ring inset-ring-border" data-chat-kind={kind} data-testid={testId} data-entry-id={entryId}>
      <div className="flex items-center gap-2 text-label-sm font-medium text-secondary">
        {icon}
        <span>{title}</span>
      </div>
      {children}
    </li>
  )
}

/** The budget the person gave a thread that did not start yet. */
function BudgetLine({ thread }: { thread: PlannedThread }) {
  const { t } = useTranslation()
  if (!thread.budgetUsd) return null
  return <div className="text-label-sm text-tertiary" data-testid="card-thread-budget">{t('threads.cards.budget', { budget: usd(thread.budgetUsd) })}</div>
}

/** **Suggested threads**: each row starts with its arrow; Start all; Dismiss. */
export function SuggestedThreadsCardView({ card, decisions, onAction }: CardProps<SuggestedThreadsCard>) {
  const { t } = useTranslation()
  const when = useWhen()
  const { busy, run, may } = useCardAction(card.id, onAction)
  const status = suggestionsStatus(card, decisions)
  // MCH-2: where the person lets each of them work, until it starts
  const [worksOn, setWorksOn] = useState<Record<string, ThreadWorksOn>>({})
  return (
    <CardFrame kind="suggested-threads" icon={<ListChecks className="size-3.5" aria-hidden="true" />} title={t('threads.cards.suggested.title')} testId="suggested-threads-card" entryId={card.id}>
      <ul className="divide-y divide-separator rounded-sm bg-fill-hover/40" aria-label={t('threads.cards.suggested.title')}>
        {card.threads.map(thread => {
          const started = status.started.get(thread.key)
          return (
            <li key={thread.key} className="flex items-start gap-2 px-2.5 py-2" data-suggestion-key={thread.key} data-started={started ? 'true' : undefined}>
              <div className="min-w-0 flex-1">
                <div dir="auto" className="font-medium">{thread.title}</div>
                <div dir="auto" className="line-clamp-3 whitespace-pre-wrap break-words text-label-sm text-secondary"><TextWithCode text={thread.task} /></div>
                <BudgetLine thread={thread} />
                {!started && !status.dismissed && (
                  <PlannedWorksOn thread={thread} value={worksOn[thread.key] ?? thread.worksOn} onChange={next => setWorksOn(all => ({ ...all, [thread.key]: next }))} disabled={busy} />
                )}
              </div>
              {started ? (
                <Info_Badge color="success" dot>{t('threads.cards.suggested.started')}</Info_Badge>
              ) : !status.dismissed && may('start') && (
                <Button
                  size="icon"
                  variant="ghost"
                  disabled={busy}
                  aria-label={t('threads.cards.suggested.start', { title: thread.title })}
                  title={t('threads.cards.suggested.start', { title: thread.title })}
                  onClick={() => { void run({ action: 'start', key: thread.key, ...(worksOn[thread.key] ? { worksOn: worksOn[thread.key] } : {}) }) }}
                >
                  <ArrowRight className="size-4" aria-hidden="true" />
                </Button>
              )}
            </li>
          )
        })}
      </ul>
      {status.dismissed ? (
        <div className="text-label-sm text-tertiary" data-testid="card-dismissed">{t('threads.cards.dismissed', { time: when(status.dismissed.at) })}</div>
      ) : status.left.length > 0 && (
        <div className="flex gap-2">
          {may('start_all') && <Button size="sm" variant="secondary" disabled={busy} onClick={() => { void run({ action: 'start_all', ...(Object.keys(worksOn).length ? { worksOn } : {}) }) }}>{t('threads.cards.suggested.startAll')}</Button>}
          {may('dismiss') ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => { void run({ action: 'dismiss' }) }}>{t('threads.cards.dismiss')}</Button> : <WaitsForOthers />}
        </div>
      )}
    </CardFrame>
  )
}

/**
 * **Plan**: the threads in order with their waits and Done when lines; Edit, Start, Dismiss. PRQ-10: of a stack each part stands on the one before it, so
 * Edit changes their order too, and two parts are the least.
 */
export function PlanCardView({ card, decisions, onAction }: CardProps<PlanCard>) {
  const { t } = useTranslation()
  const when = useWhen()
  const { busy, run, may } = useCardAction(card.id, onAction)
  const [draft, setDraft] = useState<PlannedThread[] | null>(null)
  const [editing, setEditing] = useState(false)
  const outcome = cardOutcome(decisions)
  const { stack } = card
  const least = stack && !stack.on ? 2 : 1
  // The plan as the person last kept it (Done editing), else as the coordinator posted it.
  const now = draft ?? planThreadsNow(card, decisions)
  const shown = stack ? editedStack(card, now) : now
  const startable = shown.length < least ? undefined : startablePlan(shown)
  /** **Done editing**: the edited plan is kept on the card; one that cannot start stays in edit. */
  const draftSince = useUnchangedSince(draft)
  const doneEditing = async () => {
    if (!draft) {
      setEditing(false)
      return
    }
    if (!startable) return
    const isDraftOfThen = draftSince()
    if (await run({ action: 'edit_plan', threads: startable }) && isDraftOfThen()) {
      setDraft(null)
      setEditing(false)
    }
  }
  const titles = new Map(shown.map(th => [th.key, th.title]))

  const change = (key: string, patch: Partial<PlannedThread>) => {
    setDraft(shown.map(th => (th.key === key ? { ...th, ...patch } : th)))
  }
  const remove = (key: string) => {
    // A thread taken off the plan takes the waits on it with it.
    setDraft(shown.filter(th => th.key !== key).map(th => ({ ...th, waitsFor: (th.waitsFor ?? []).filter(k => k !== key) })))
  }
  const move = (at: number, by: number) => {
    const parts = [...shown]
    parts.splice(at + by, 0, ...parts.splice(at, 1))
    setDraft(parts)
  }
  const name = stack ? t('threads.stack.title', { count: shown.length }) : t('threads.cards.plan.title')

  return (
    <CardFrame kind="plan-card" icon={<ClipboardList className="size-3.5" aria-hidden="true" />} title={t('threads.cards.plan.title')} testId="plan-card" entryId={card.id}>
      {stack && <StackHeading title={name} />}
      {card.summary && <div dir="auto" className="whitespace-pre-wrap break-words"><TextWithCode text={card.summary} /></div>}
      <StackSource card={card} />
      {planEdited(decisions) && !draft && <div className="text-label-sm text-tertiary" data-testid="plan-edited">{t('threads.cards.plan.edited')}</div>}
      <ol className="space-y-2" aria-label={name}>
        {shown.map((thread, index) => {
          const waits = stack ? [] : (thread.waitsFor ?? []).map(key => titles.get(key)).filter((title): title is string => !!title)
          return (
            <li key={thread.key} className="flex gap-2 rounded-sm bg-fill-hover/40 px-2.5 py-2" data-plan-key={thread.key}>
              {stack ? <PartNumber place={index + 1} /> : <span className="w-5 shrink-0 text-right text-label-sm text-tertiary">{index + 1}.</span>}
              {editing ? (
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Input
                    value={thread.title}
                    aria-label={t('threads.cards.plan.titleLabel')}
                    onChange={(event) => change(thread.key, { title: event.target.value })}
                  />
                  <Textarea
                    value={thread.task}
                    rows={3}
                    aria-label={t('threads.cards.plan.taskLabel')}
                    onChange={(event) => change(thread.key, { task: event.target.value })}
                  />
                  <Textarea
                    value={(thread.doneWhen ?? []).join('\n')}
                    rows={2}
                    aria-label={t('threads.cards.plan.doneWhenLabel')}
                    placeholder={t('threads.cards.plan.doneWhenLabel')}
                    onChange={(event) => change(thread.key, { doneWhen: event.target.value.split('\n') })}
                  />
                  {waits.length > 0 && <div className="text-label-sm text-secondary">{t('threads.cards.plan.waitsFor', { titles: waits.map(w => `“${w}”`).join(', ') })}</div>}
                  {!stack && <PlannedWorksOn thread={thread} value={thread.worksOn} onChange={worksOn => change(thread.key, { worksOn })} disabled={busy} />}
                  <div className="flex flex-wrap items-center gap-1">
                    {stack && (
                      <>
                        <IconButton size="sm" disabled={index === 0} aria-label={t('threads.stack.moveUp', { title: thread.title })} tooltip icon={<ArrowUp className="size-3.5" />} onClick={() => move(index, -1)} />
                        <IconButton size="sm" disabled={index === shown.length - 1} aria-label={t('threads.stack.moveDown', { title: thread.title })} tooltip icon={<ArrowDown className="size-3.5" />} onClick={() => move(index, 1)} />
                      </>
                    )}
                    <Button size="sm" variant="ghost" disabled={!!stack && shown.length <= least} onClick={() => remove(thread.key)} aria-label={t('threads.cards.plan.remove', { title: thread.title })}>
                      <Trash2 className="size-3.5" aria-hidden="true" />
                      {t('threads.cards.plan.removeShort')}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div dir="auto" className="break-words font-medium">{thread.title}</div>
                  {thread.files && (
                    <div className="flex flex-wrap gap-x-1.5 text-label-sm text-tertiary" data-testid="stack-part-files" title={thread.files.join('\n')}>
                      <span>{t('threads.stack.files', { count: filesNamed(thread.files) })}</span>
                      <span aria-hidden="true">·</span>
                      <StackSizeText size={thread.size} />
                    </div>
                  )}
                  <div dir="auto" className="line-clamp-3 whitespace-pre-wrap break-words text-label-sm text-secondary"><TextWithCode text={thread.task} /></div>
                  <BudgetLine thread={thread} />
                  {!stack && <PlannedWorksOn thread={thread} value={thread.worksOn} />}
                  {waits.length > 0 && (
                    <div className="text-label-sm text-secondary" data-testid="plan-waits-for">{t('threads.cards.plan.waitsFor', { titles: waits.map(w => `“${w}”`).join(', ') })}</div>
                  )}
                  {(thread.doneWhen?.length ?? 0) > 0 && (
                    <div className="text-label-sm text-tertiary">
                      <span>{t('threads.cards.plan.doneWhen')}</span>
                      <ul className="ml-4 list-disc">
                        {thread.doneWhen!.map((line, i) => <li key={i}><TextWithCode text={line} /></li>)}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ol>
      {outcome ? (
        <div className="text-label-sm text-tertiary" data-testid={outcome.action === 'dismiss' ? 'card-dismissed' : 'plan-started'}>
          {outcome.action === 'dismiss'
            ? t('threads.cards.dismissed', { time: when(outcome.at) })
            : t('threads.cards.plan.started', { count: outcome.threadIds?.length ?? 0, time: when(outcome.at) })}
        </div>
      ) : (
        <div className="space-y-1">
          {!startable && <div className="text-label-sm text-destructive" role="alert">{t('threads.cards.plan.notStartable')}</div>}
          <div className="flex flex-wrap gap-2">
            {may('start_plan') ? (
              <Button size="sm" variant="secondary" disabled={busy || !startable || editing} onClick={() => { if (startable) void run({ action: 'start_plan', threads: startable }) }}>
                {t('threads.cards.plan.start')}
              </Button>
            ) : <WaitsForOthers className="self-center" />}
            {may('edit_plan') && (
              <Button size="sm" variant="ghost" disabled={busy || (editing && !!draft && !startable)} onClick={() => { if (editing) void doneEditing(); else setEditing(true) }}>
                {editing ? <Check className="size-3.5" aria-hidden="true" /> : <Pencil className="size-3.5" aria-hidden="true" />}
                {editing ? t('threads.cards.plan.doneEditing') : t('threads.cards.plan.edit')}
              </Button>
            )}
            {may('dismiss') && <Button size="sm" variant="ghost" disabled={busy} onClick={() => { void run({ action: 'dismiss' }) }}>{t('threads.cards.dismiss')}</Button>}
          </div>
        </div>
      )}
    </CardFrame>
  )
}

/** **Decision**: one question, its options (one Recommended), then what was chosen and when. */
export function DecisionCardView({ card, decisions, threads, onAction }: CardProps<DecisionCard>) {
  const { t } = useTranslation()
  const when = useWhen()
  const { busy, run, may } = useCardAction(card.id, onAction)
  const outcome = cardOutcome(decisions)
  const chosen = outcome?.action === 'choose' ? outcome.option : undefined
  const thread = card.threadId ? threads.get(card.threadId) : undefined
  return (
    <CardFrame kind="decision-card" icon={<HelpCircle className="size-3.5" aria-hidden="true" />} title={t('threads.cards.decision.title')} testId="decision-card">
      <div dir="auto" className="font-medium">{card.question}</div>
      {card.context && <div dir="auto" className="whitespace-pre-wrap break-words text-label-sm text-secondary"><TextWithCode text={card.context} /></div>}
      {card.threadId && <div className="text-label-sm text-tertiary">{t('threads.cards.decision.forThread', { title: thread?.title ?? card.threadId })}</div>}
      <div className="grid gap-1.5" role="group" aria-label={card.question}>
        {card.options.map((option, index) => {
          const isChosen = chosen === index
          return (
            <button
              key={index}
              type="button"
              disabled={busy || !!outcome || !may('choose')}
              aria-pressed={outcome ? isChosen : undefined}
              onClick={() => { void run({ action: 'choose', option: index }) }}
              className={cn(
                'flex w-full flex-col items-start gap-0.5 rounded-sm px-2.5 py-2 text-left inset-ring inset-ring-border',
                !outcome && may('choose') && 'hover:bg-fill-hover',
                isChosen && 'bg-accent/10 inset-ring-accent',
                outcome && !isChosen && 'opacity-60',
              )}
              data-option-index={index}
            >
              <span className="flex items-center gap-2 font-medium">
                <span dir="auto">{option.label}</span>
                {index === card.recommended && <Info_Badge color="default">{t('threads.cards.decision.recommended')}</Info_Badge>}
                {isChosen && <Check className="size-3.5 text-accent" aria-hidden="true" />}
              </span>
              {option.consequence && <span dir="auto" className="text-label-sm text-secondary">{option.consequence}</span>}
            </button>
          )
        })}
      </div>
      {outcome ? (
        <div className="text-label-sm text-tertiary" data-testid={chosen !== undefined ? 'decision-chosen' : 'card-dismissed'}>
          {chosen !== undefined
            ? t(card.threadId ? 'threads.cards.decision.choseForThread' : 'threads.cards.decision.chose', {
                label: card.options[chosen]?.label ?? '',
                time: when(outcome.at),
                title: thread?.title ?? card.threadId ?? '',
              })
            : t('threads.cards.dismissed', { time: when(outcome.at) })}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {!may('choose') && <WaitsForOthers />}
          {may('dismiss') && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => { void run({ action: 'dismiss' }) }}>
              <X className="size-3.5" aria-hidden="true" />
              {t('threads.cards.dismiss')}
            </Button>
          )}
        </div>
      )}
    </CardFrame>
  )
}

/** THR-03 **Project instructions**: the proposed text; Save or Dismiss, then what the person did and when. */
export function InstructionsCardView({ card, decisions, onAction }: CardProps<InstructionsCard>) {
  const { t } = useTranslation()
  const when = useWhen()
  const { busy, run, may } = useCardAction(card.id, onAction)
  const outcome = cardOutcome(decisions)
  return (
    <CardFrame kind="instructions-card" icon={<FileText className="size-3.5" aria-hidden="true" />} title={t('threads.cards.instructions.title')} testId="instructions-card">
      {card.why && <div className="font-medium">{card.why}</div>}
      <div className="max-h-64 overflow-auto whitespace-pre-wrap rounded-sm bg-foreground/[0.03] px-2.5 py-2 text-label-sm" data-testid="instructions-card-text">
        {card.text || <span className="text-tertiary">{t('threads.cards.instructions.empty')}</span>}
      </div>
      {outcome ? (
        <div className="text-label-sm text-tertiary" data-testid={outcome.action === 'save' ? 'instructions-saved' : 'card-dismissed'}>
          {outcome.action === 'save' ? t('threads.cards.instructions.saved', { time: when(outcome.at) }) : t('threads.cards.dismissed', { time: when(outcome.at) })}
        </div>
      ) : (
        <div className="flex gap-2">
          {may('save') ? (
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => { void run({ action: 'save' }) }} data-testid="instructions-card-save">
              <Save className="size-3.5" aria-hidden="true" />
              {t('threads.cards.instructions.save')}
            </Button>
          ) : <WaitsForOthers className="self-center" />}
          {may('dismiss') && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => { void run({ action: 'dismiss' }) }}>
              <X className="size-3.5" aria-hidden="true" />
              {t('threads.cards.dismiss')}
            </Button>
          )}
        </div>
      )}
    </CardFrame>
  )
}

/** THR-03 **Remove folder**: the folder and the threads still working there; Remove or Dismiss. */
export function FolderRemovalCardView({ card, decisions, threads, onAction }: CardProps<FolderRemovalCard>) {
  const { t } = useTranslation()
  const when = useWhen()
  const { busy, run, may } = useCardAction(card.id, onAction)
  const outcome = cardOutcome(decisions)
  return (
    <CardFrame kind="folder-removal-card" icon={<FolderMinus className="size-3.5" aria-hidden="true" />} title={t('threads.cards.folderRemoval.title')} testId="folder-removal-card">
      <div className="font-mono text-label-sm break-all">{card.folder}</div>
      {card.threadIds.length > 0 ? (
        <div className="text-label-sm text-secondary">
          <div>{t('threads.cards.folderRemoval.working', { count: card.threadIds.length })}</div>
          <ul className="list-disc pl-5">
            {card.threadIds.map(id => <li key={id}>{threads.get(id)?.title ?? id}</li>)}
          </ul>
        </div>
      ) : (
        <div className="text-label-sm text-secondary">{t('threads.cards.folderRemoval.noneWorking')}</div>
      )}
      {outcome ? (
        <div className="text-label-sm text-tertiary" data-testid={outcome.action === 'remove' ? 'folder-removed' : 'card-dismissed'}>
          {outcome.action === 'remove' ? t('threads.cards.folderRemoval.removed', { time: when(outcome.at) }) : t('threads.cards.dismissed', { time: when(outcome.at) })}
        </div>
      ) : (
        <div className="flex gap-2">
          {may('remove') ? (
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => { void run({ action: 'remove' }) }} data-testid="folder-removal-remove">
              <Trash2 className="size-3.5" aria-hidden="true" />
              {t('threads.cards.folderRemoval.remove')}
            </Button>
          ) : <WaitsForOthers className="self-center" />}
          {may('dismiss') && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => { void run({ action: 'dismiss' }) }}>
              <X className="size-3.5" aria-hidden="true" />
              {t('threads.cards.dismiss')}
            </Button>
          )}
        </div>
      )}
    </CardFrame>
  )
}

/** Sends a card action; a refusal shows as a toast with why (the card keeps its buttons to try again). */
export function useProjectCardAction(workspaceId: string, projectSlug: string) {
  const { t } = useTranslation()
  return React.useCallback(async (cardId: string, action: CardAction): Promise<boolean> => {
    try {
      await window.electronAPI.threads.cardAction(workspaceId, projectSlug, cardId, action)
      return true
    } catch (err) {
      const message = (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
      toast.error(t('threads.cards.actionFailed'), { description: message })
      return false
    }
  }, [workspaceId, projectSlug, t])
}

/** A scheduled task that a card suggests: its name, and when it would run by the clock it was suggested for, with its zone where that is not the reader's. */
function SuggestedSchedule({ schedule }: { schedule: NonNullable<SetupItem['schedule']> }) {
  const { t } = useTranslation()
  const formatDateTime = useDateTimeFormat()
  let when: string | null = null
  try {
    // Also a date that has passed since is told: pressing says that it has
    const timing = scheduleToolTiming({ ...schedule, every_minutes: schedule.everyMinutes }, 0, schedule.timeZone)
    const { cron, runAt } = { cron: undefined, runAt: undefined, ...timing }
    const zone = foreignZone({ cron, timezone: schedule.timeZone, runAt }, localTimeZone() ?? undefined)
    when = scheduleInWords(describeSchedule(cron, runAt), t, formatDateTime) + (zone ? ` (${zone})` : '')
  } catch { /* fields that say no time: pressing says what is wrong with them */ }
  return <div className="text-label-sm text-secondary">{when ? `${schedule.name} · ${when}` : schedule.name}</div>
}

/**
 * THR-24 **Setup recommendations**: each row with a switch, all on; **Update setup** applies the rows
 * left on, **Dismiss** applies nothing. Then what was kept, and each row that could not be applied.
 */
export function SetupCardView({ card, decisions, onAction }: CardProps<SetupCard>) {
  const { t } = useTranslation()
  const when = useWhen()
  const { busy, run, may } = useCardAction(card.id, onAction)
  const status = setupStatus(decisions)
  const [on, setOn] = useState<Set<string>>(() => new Set(card.items.map(item => item.key)))
  const decided = status.decided
  return (
    <CardFrame kind="setup-card" icon={<Settings2 className="size-3.5" aria-hidden="true" />} title={t('threads.cards.setup.title')} testId="setup-card">
      {!decided && <div className="text-label-sm text-secondary">{t('threads.cards.setup.intro')}</div>}
      <ul className="divide-y divide-separator rounded-sm bg-fill-hover/40" aria-label={t('threads.cards.setup.title')}>
        {card.items.map(item => {
          const checked = decided ? status.kept.has(item.key) : on.has(item.key)
          const failed = status.failed.get(item.key)
          const summary = setupItemSummary(item)
          return (
            <li key={item.key} className="flex items-start gap-2 px-2.5 py-2" data-setup-key={item.key} data-setup-kind={item.kind}>
              <input
                type="checkbox"
                className="mt-1"
                checked={checked}
                disabled={!!decided || busy || !may('update_setup')}
                aria-label={item.label}
                onChange={(event) => {
                  const next = new Set(on)
                  if (event.target.checked) next.add(item.key)
                  else next.delete(item.key)
                  setOn(next)
                }}
                data-testid="setup-card-switch"
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{item.label}</span>
                  <span className="text-label-sm text-tertiary">{t(`threads.cards.setup.kind.${item.kind}`)}</span>
                </div>
                {item.thread && <div className="text-label-sm text-secondary line-clamp-3 whitespace-pre-wrap break-words"><TextWithCode text={item.thread.task} /></div>}
                {item.schedule && <SuggestedSchedule schedule={item.schedule} />}
                {summary && <div className={cn('text-label-sm text-secondary', item.command || item.lines ? 'font-mono break-all' : 'break-words')}>{summary}</div>}
                {item.kind === 'setup_command' && <div className="text-label-sm text-tertiary">{t('threads.cards.setup.setupNote')}</div>}
                {item.kind === 'run_command' && <div className="text-label-sm text-tertiary">{t('threads.cards.setup.runNote')}</div>}
                {item.kind === 'worktree_include' && item.folder && <div className="text-label-sm text-tertiary">{t('threads.cards.setup.includeIn', { folder: item.folder })}</div>}
                {failed && <div className="text-label-sm text-destructive" data-testid="setup-card-failed">{t('threads.cards.setup.failed', { reason: failed })}</div>}
              </div>
            </li>
          )
        })}
      </ul>
      {decided ? (
        <div className="text-label-sm text-tertiary" data-testid={decided.action === 'update_setup' ? 'setup-card-updated' : 'card-dismissed'}>
          {decided.action === 'update_setup'
            ? t('threads.cards.setup.updated', { count: status.kept.size, total: card.items.length, time: when(decided.at) })
            : t('threads.cards.dismissed', { time: when(decided.at) })}
        </div>
      ) : (
        <div className="flex gap-2">
          {may('update_setup') ? (
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => { void run({ action: 'update_setup', selected: card.items.map(item => item.key).filter(key => on.has(key)) }) }} data-testid="setup-card-update">
              <Check className="size-3.5" aria-hidden="true" />
              {t('threads.cards.setup.update')}
            </Button>
          ) : <WaitsForOthers className="self-center" />}
          {may('dismiss') && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => { void run({ action: 'dismiss' }) }} data-testid="setup-card-dismiss">
              <X className="size-3.5" aria-hidden="true" />
              {t('threads.cards.dismiss')}
            </Button>
          )}
        </div>
      )}
    </CardFrame>
  )
}
