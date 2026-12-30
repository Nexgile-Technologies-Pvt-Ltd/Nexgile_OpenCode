/**
 * SOU-2: what the sources of a proposed page do not agree on, on its card in the chat: how many there are of each kind, and each one with its place,
 * what the other source says and the question, read when somebody opens the list. Once the page is there they stand at their sentences, and
 * the card says so, also when some are still to come.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FINDING_KINDS, type AgentChatMessage, type AgentChatProposal, type ProposedFlags } from '@nexgile/platform-client'
import { SecondaryButton } from '../../../pages/page-parts'
import { platform } from '../../../shell/platform'
import { LoadingStatus } from '../../../shell/LoadingState'
import { KindChip } from '../../components/KindChip'
import { anchorWords } from '../../comments/other-place'
import { specsProblem, type SpecsProblem } from '../../specs-errors'
import { langOf } from '../../text-lang'

type Proposed = Extract<AgentChatProposal, { kind: 'document' }>

export function ProposalFlags({ message, proposal, orgId }: { message: Pick<AgentChatMessage, 'id' | 'chatId'>; proposal: Proposed; orgId: string }) {
  const { t } = useTranslation()
  const [read, setRead] = useState<ProposedFlags['items'] | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [isReading, setIsReading] = useState(false)
  const counts = proposal.flagCounts
  if (!counts) return null
  const all = FINDING_KINDS.reduce((sum, kind) => sum + counts[kind], 0)
  if (all === 0) return null
  const load = async () => {
    if (isReading || read) return
    setIsReading(true)
    setProblem(null)
    try {
      setRead((await platform.call('specs.flags.proposed', { params: { orgId, chatId: message.chatId, messageId: message.id, proposalId: proposal.id } })).items)
    } catch (error) {
      setProblem(specsProblem(error))
    }
    setIsReading(false)
  }
  return (
    <div className="flex min-w-0 flex-col gap-1 text-label-sm" data-proposal-flags={all}>
      <p>{t('specs.agent.chat.proposal.flags.wait', { count: all })}</p>
      <div className="flex flex-wrap gap-1.5">
        {FINDING_KINDS.map((kind) => (
          <KindChip key={kind} kind={kind} count={counts[kind]} />
        ))}
      </div>
      <details onToggle={(event) => event.currentTarget.open && void load()} data-proposal-flags-list="">
        <summary className="w-fit cursor-pointer rounded-sm text-foreground/70 outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11">{t('specs.agent.chat.proposal.flags.show')}</summary>
        {isReading && <LoadingStatus>{t('specs.agent.chat.proposal.flags.reading')}</LoadingStatus>}
        {problem && (
          <div className="flex flex-col items-start gap-1.5 pt-1" role="alert" data-proposal-flags-problem="">
            <p className="text-destructive">{t(problem.key, problem.values)}</p>
            <SecondaryButton className="h-7 px-2 text-label-sm" onClick={() => void load()}>
              {t('specs.comments.panel.retry')}
            </SecondaryButton>
          </div>
        )}
        {read && (
          <ol className="flex flex-col gap-2 pt-1.5">
            {read.map((flag, i) => (
              <li key={i} className="flex min-w-0 flex-col gap-0.5 border-s-2 border-border ps-2 wrap-anywhere" data-proposal-flag={flag.kind}>
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-foreground/70">
                  <KindChip kind={flag.kind} />
                  {anchorWords(flag.anchor, flag.line)}
                </span>
                {flag.says && (
                  <span lang={langOf(flag.says)} dir="auto">
                    {flag.says}
                  </span>
                )}
                <span className="font-medium" lang={langOf(flag.question)} dir="auto">
                  {flag.question}
                </span>
              </li>
            ))}
          </ol>
        )}
      </details>
    </div>
  )
}
