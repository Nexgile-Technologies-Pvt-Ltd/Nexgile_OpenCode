/**
 * OLD-1: Accept all and Reject all for every document that a run wrote from the code, asked once with the numbers (`decide-run.ts`). It stands
 * on the page of the old system and in the menu of the review bar, and what was decided is undone as one (`undo-stack.ts`).
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCheck, X } from 'lucide-react'
import type { PendingSuggestionsDocument, PendingSuggestionsDocuments, PlatformClient } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import type { ChatPlace } from '../agent/chat/answer'
import { counted, type ChangesDecision } from '../agent/chat/changes'
import type { PageBarGroup } from '../components/PageBar'
import { decidedRunWords, decideRun, partsOfRun, readRun, waitingIn, type DecidedRun } from './decide-run'
import { decisionErrorKey } from './errors'
import { undoDecision, undoWords } from './undo-decision'
import { useDecided, type UndoStack } from './undo-stack'

export interface RunDecisionProps {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  projectId: string
  /** Null: there is no run, or the person may not decide. */
  runId: string | null
  place: ChatPlace | null
  /** OLD-3: the run wrote no documents: these are new words for rules that it read beside their code. */
  isOfRules?: boolean
  stack: UndoStack
  /** What came of it, in words; also when it could not begin. `at`: when, for the decision that `stack` can bring back; null where nothing was decided. */
  onDone(words: string[], at: number | null): void
}

interface Asked {
  decision: ChangesDecision
  runId: string
  documents: PendingSuggestionsDocument[]
}

export interface RunDecision {
  /** Reads what waits, and then asks. */
  ask(decision: ChangesDecision): Promise<void>
  /** Being read for the question. */
  isReading: boolean
  menuOf(waiting: PendingSuggestionsDocuments['waiting'] | null): PageBarGroup
  dialog: ReactNode
}

export function useRunDecision({ client, orgId, projectId, runId, place, isOfRules = false, stack, onDone }: RunDecisionProps): RunDecision {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const [isReading, setReading] = useState(false)
  const [asked, setAsked] = useState<Asked | null>(null)
  const isHere = useRef(true)
  useEffect(() => {
    isHere.current = true
    return () => {
      isHere.current = false
    }
  }, [])
  const ask = async (decision: ChangesDecision) => {
    if (runId === null || isReading) return
    setReading(true)
    try {
      const documents = await readRun(client, { orgId, projectId, runId })
      if (!isHere.current) return
      // somebody was faster, or all that is left stands in approved documents
      if (waitingIn(documents).suggestions === 0) onDone([t(documents.length === 0 ? 'specs.suggestions.dock.allDecided' : 'specs.suggestions.run.allApproved')], null)
      else setAsked({ decision, runId, documents })
    } catch (error) {
      if (isHere.current) onDone([t(decisionErrorKey(error))], null)
    } finally {
      if (isHere.current) setReading(false)
    }
  }
  const onEnd = (asked: Asked, decided: DecidedRun) => {
    const parts = partsOfRun(decided, asked.documents, place, asked.runId, t)
    // also when the person has left the page meanwhile
    const at = parts.length > 0 ? Date.now() : null
    if (at !== null) stack.add({ orgId, projectId, chatId: asked.runId.toLowerCase(), decision: asked.decision, parts }, at)
    if (!isHere.current) return
    setAsked(null)
    onDone(decidedRunWords(decided, asked.documents, t, locale), at)
  }
  return {
    ask,
    isReading,
    menuOf(waiting) {
      const isOffered = runId !== null && waiting !== null && waiting.suggestions > 0
      const values = counted(t, locale, { ...waiting })
      const entry = (decision: ChangesDecision) => ({
        id: `${decision}-run`,
        label: t(decision === 'accept' ? 'specs.suggestions.dock.acceptEverywhere' : 'specs.suggestions.dock.rejectEverywhere', values),
        icon: decision === 'accept' ? CheckCheck : X,
        onSelect: () => void ask(decision),
      })
      return { id: 'run', label: t('specs.suggestions.run.everywhere'), entries: isOffered ? [entry('accept'), entry('reject')] : [] }
    },
    dialog: asked && <DecideRunDialog asked={asked} isOfRules={isOfRules} client={client} orgId={orgId} locale={locale} onClose={() => setAsked(null)} onEnd={(decided) => onEnd(asked, decided)} />,
  }
}

function DecideRunDialog({ asked, isOfRules, client, orgId, locale, onClose, onEnd }: { asked: Asked; isOfRules: boolean; client: RunDecisionProps['client']; orgId: string; locale: string; onClose(): void; onEnd(decided: DecidedRun): void }) {
  const { t } = useTranslation()
  const [done, setDone] = useState<number | null>(null)
  const [isStopping, setStopping] = useState(false)
  const isStopped = useRef(false)
  const isAtWork = useRef(false)
  const accept = asked.decision === 'accept'
  const values = counted(t, locale, waitingIn(asked.documents))
  const approved = asked.documents.filter((d) => d.locked).length
  const all = asked.documents.length
  const isBusy = done !== null
  const start = async () => {
    if (isAtWork.current) return
    isAtWork.current = true
    setDone(0)
    onEnd(await decideRun(client, { orgId, runId: asked.runId }, asked.documents, asked.decision, { onStep: setDone, isStopped: () => isStopped.current }))
  }
  const Button = accept ? PrimaryButton : DangerButton
  return (
    <SettingsDialog
      name="run-changes"
      title={t(accept ? 'specs.agent.chat.changes.confirm.acceptAllTitle' : 'specs.agent.chat.changes.confirm.rejectAllTitle', values)}
      description={
        <>
          <p>{t(!accept ? 'specs.suggestions.run.rejectText' : isOfRules ? 'specs.suggestions.run.wordsText' : 'specs.suggestions.run.acceptText')}</p>
          {accept && !isOfRules && <p>{t('specs.suggestions.run.notRight', { step: t('specs.oldSystem.step.check') })}</p>}
          {approved > 0 && <p>{t('specs.suggestions.run.approved', { count: approved })}</p>}
        </>
      }
      busy={isBusy}
      onClose={onClose}
      onSubmit={() => void start()}
      actions={
        <>
          {isBusy ? (
            <SecondaryButton onClick={() => {
              isStopped.current = true
              setStopping(true)
            }} disabled={isStopping} data-run-stop="">{t(isStopping ? 'specs.suggestions.run.stopping' : 'specs.suggestions.run.stop')}</SecondaryButton>
          ) : (
            <SecondaryButton onClick={onClose}>{t('cloud.common.cancel')}</SecondaryButton>
          )}
          <Button type="submit" disabled={isBusy} aria-disabled={isBusy} data-run-confirm="">
            {isBusy ? t(accept ? 'specs.agent.chat.changes.accepting' : 'specs.agent.chat.changes.rejecting') : t(accept ? 'specs.agent.chat.changes.confirm.accept' : 'specs.agent.chat.changes.confirm.reject', values)}
          </Button>
        </>
      }
    >
      {isBusy && (
        <div className="flex min-w-0 flex-col gap-1">
          <progress className="h-1.5 w-full" value={done} max={all} aria-label={t('specs.suggestions.run.howFar')} data-run-progress={`${done}/${all}`} />
          <p className="text-label-sm text-foreground/70">{t('specs.suggestions.run.progress', { done: formatNumber(done, { locale }), all: formatNumber(all, { locale }) })}</p>
        </div>
      )}
    </SettingsDialog>
  )
}

/**
 * What came of a decision on the page where it was asked for, with Undo while that decision (`at`) can be brought back: never one from before,
 * which these words do not name.
 */
export function RunOutcome({ words, at, client, stack, runId, onUndone, onClose }: { words: readonly string[]; at: number | null; client: RunDecisionProps['client']; stack: UndoStack; runId: string | null; onUndone(words: string[]): void; onClose(): void }) {
  const { t } = useTranslation()
  const last = useDecided(stack).find((entry) => entry.at === at && entry.chatId === runId?.toLowerCase())
  const [isBusy, setBusy] = useState(false)
  const isAtWork = useRef(false)
  const line = useRef<HTMLDivElement>(null)
  const said = words.join(' ')
  // the button that was pressed may be gone with what it stood for
  useEffect(() => line.current?.focus({ preventScroll: true }), [said])
  const undo = async () => {
    if (!last || isAtWork.current) return
    isAtWork.current = true
    setBusy(true)
    const { words: back, problem } = await undoDecision(client, stack, last, t)
    isAtWork.current = false
    setBusy(false)
    onUndone([...back, ...(problem ? [t(problem)] : [])])
  }
  return (
    <div ref={line} tabIndex={-1} role="status" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border px-3 py-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" data-run-outcome="">
      <p className="min-w-0 flex-1 basis-64 wrap-anywhere">{said}</p>
      {last && <SecondaryButton onClick={() => void undo()} disabled={isBusy} aria-busy={isBusy || undefined} title={undoWords(last, t)} data-run-undo="">{t('specs.suggestions.dock.undo')}</SecondaryButton>}
      <SecondaryButton onClick={onClose} data-run-outcome-close="">{t('specs.suggestions.dock.close')}</SecondaryButton>
    </div>
  )
}
