/** What to take over for the next time (WIS-6): one row for each proposal, with its words, where they go to, and a yes or a no; and what was taken over, with its way back. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { RotateCcw } from 'lucide-react'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { Proposal } from '@nexgile/shared/look-back'
import type { OpenProposal, Place, TakenProposal } from '@nexgile/shared/look-back/types'
import { useDay } from '@/components/memory/note-words'
import { TextWithCode } from '@/components/projects/threads/TextWithCode'
import { Button } from '@/components/ui/button'
import { useRightsCheck, useRoleAllows } from '@/host'
import { proposalName, proposalWords, targetWords } from './look-back-words'
import type { LookBackAnswers } from './use-look-back'

export const StepLink = ({ place, onStep }: { place: Place; onStep: (place: Place) => void }) => {
  const { t } = useTranslation()
  return <Button variant="link" size="sm" className="h-auto min-h-6 p-0" onClick={() => onStep(place)} data-look-step={place.step}>{t('lookBack.step', { number: place.step })}</Button>
}

/** Whether the person may write there: the right that writing it by hand needs. */
export function useMayTake(workspaceId: string): (sessionId: string, target: OpenProposal['target']) => boolean {
  const mayAnswer = useRoleAllows(RPC_CHANNELS.lookBack.ANSWER)
  const allows = useRightsCheck()
  return (sessionId, target) => mayAnswer && allows(RPC_CHANNELS.lookBack.ANSWER, [workspaceId, sessionId, target])
}

/** A sentence that is written somewhere stands in quotes; what is done, or said beside a box, does not. */
function Said({ text, kind }: { text: string; kind: Proposal['kind'] }) {
  const { t } = useTranslation()
  return <p dir="auto" className="text-label text-foreground wrap-anywhere"><TextWithCode text={kind === 'environment' || kind === 'ask' ? text : t('memoryTidy.quote', { text })} /></p>
}

export function ProposalRows<P extends OpenProposal>({ proposals, isWorkstream, sessionOf, workspaceId, answers, onAnswered, foot }: {
  proposals: readonly P[]
  /** Its notes go into the memory of the workstream. */
  isWorkstream: boolean
  /** The chat that a proposal is answered in. */
  sessionOf: (proposal: P) => string
  workspaceId: string
  answers: LookBackAnswers
  /** The row goes with its answer: the focus goes on from here. */
  onAnswered: () => void
  foot: (proposal: P) => ReactNode
}) {
  const { t } = useTranslation()
  const mayTake = useMayTake(workspaceId)
  const answer = async (proposal: P, given: 'take' | 'no') => { if (await answers.answer(sessionOf(proposal), proposal, given)) onAnswered() }
  return (
    <ul className="divide-y divide-separator" data-testid="look-back-proposals">
      {proposals.map(proposal => {
        const { id, kind, target, files, skill } = proposal
        return (
          <li key={id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2.5 py-3" data-look-proposal={kind}>
            <div className="min-w-0 flex-1 basis-56 space-y-1">
              <h4 className="text-label font-semibold text-foreground">{proposalName(kind, t)}</h4>
              <Said text={proposalWords(proposal, t)} kind={kind} />
              {skill && <ol className="list-decimal space-y-0.5 ps-5 text-label-sm text-secondary wrap-anywhere">{skill.steps.map((step, index) => <li key={index} dir="auto"><TextWithCode text={step} /></li>)}</ol>}
              <div className="flex flex-wrap items-center gap-x-2 text-label-sm text-secondary">
                <p className="wrap-anywhere">{targetWords(target, isWorkstream, t)}{files && <> <code className="font-mono text-[0.92em]">{files}</code></>}</p>
                <div className="flex flex-wrap items-center gap-x-3">{foot(proposal)}</div>
              </div>
            </div>
            {mayTake(sessionOf(proposal), target) && (
              <div className="flex shrink-0 gap-2">
                <Button size="md" aria-disabled={answers.busy !== null} onClick={() => void answer(proposal, 'take')}>{t('lookBack.take')}</Button>
                <Button size="md" variant="secondary" aria-disabled={answers.busy !== null} onClick={() => void answer(proposal, 'no')}>{t('lookBack.no')}</Button>
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

export function TakenRows({ taken, workspaceId, answers }: { taken: readonly TakenProposal[]; workspaceId: string; answers: LookBackAnswers }) {
  const { t } = useTranslation()
  const day = useDay()
  const mayUndo = useRoleAllows(RPC_CHANNELS.lookBack.UNDO)
  const allows = useRightsCheck()
  if (taken.length === 0) return null
  return (
    <section aria-label={t('lookBack.taken')} className="space-y-1" data-testid="look-back-taken">
      <h4 className="text-label-sm font-semibold text-secondary">{t('lookBack.taken')}</h4>
      <ul className="divide-y divide-separator">
        {taken.map(({ id, proposal, target, at, until }) => (
          <li key={id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-2.5" data-look-taken={proposal.kind}>
            <div className="min-w-0 flex-1 basis-60 space-y-0.5">
              <Said text={proposal.text} kind={proposal.kind} />
              <p className="text-label-sm text-secondary">{proposalName(proposal.kind, t)}, {t('lookBack.takenOn', { day: day(at), until: day(until) })}</p>
            </div>
            {mayUndo && allows(RPC_CHANNELS.lookBack.UNDO, [workspaceId, target, id]) && (
              <Button variant="secondary" size="md" aria-disabled={answers.busy !== null} onClick={() => void answers.undo(target, id)}><RotateCcw className="size-3.5" aria-hidden="true" />{t('lookBack.undo')}</Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
