/**
 * SkillProposalCard — a skill suggested from the session's work (SKL-08, the Coding
 * Agent's SK-20 chat row).
 *
 * Shown after a task: "Nexgile suggests a skill: <name>: <description>". **Review** shows the
 * draft read-only (an update as a diff with the skill as it is now); **Save to this folder** /
 * **Save for me** write it, where the suggestion allows; **Dismiss** keeps the name from being
 * suggested here again for 30 days; **Don't suggest skills** turns the setting off. Nothing is
 * written before Save. The state comes from the message (`skillProposal`), so it survives a
 * reload and every window shows the same card.
 */

import * as React from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Sparkles } from 'lucide-react'
import { Spinner } from '@nexgile/ui'
import { TextWithCode } from '@/components/projects/threads/TextWithCode'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { ShikiDiffViewer } from '@/components/shiki/ShikiDiffViewer'
import { useRegisterModal } from '@/context/ModalContext'
import { cn } from '@/lib/utils'
import type { Message } from '../../../../shared/types'
import type { SkillProposalAction, SkillProposalReview, SkillProposalScope } from '@nexgile/shared/skills/proposals/types'
import { useRightsAllow } from '@/host'

export interface SkillProposalCardProps {
  message: Message
  sessionId?: string
}

const SAVE_LABEL_KEYS: Record<SkillProposalScope, string> = {
  project: 'skillProposal.saveProject',
  workspace: 'skillProposal.saveWorkspace',
  global: 'skillProposal.saveGlobal',
}

const ERROR_KEYS: Record<string, string> = {
  scopeNotOffered: 'skillProposal.errors.scopeNotOffered',
  draftProblem: 'skillProposal.errors.draftProblem',
  changedSince: 'skillProposal.errors.changedSince',
  alreadyExists: 'skillProposal.errors.alreadyExists',
  policy: 'skillProposal.errors.policy',
  noFolder: 'skillProposal.errors.noFolder',
  didNotLoad: 'skillProposal.errors.didNotLoad',
}

function errorText(t: (key: string, options?: Record<string, unknown>) => string, error: string, name: string): string {
  const separator = error.indexOf(': ')
  const code = separator === -1 ? error : error.slice(0, separator)
  const detail = separator === -1 ? '' : error.slice(separator + 2)
  const key = ERROR_KEYS[code]
  return key ? t(key, { name, reason: detail, path: detail }) : t('skillProposal.errors.failed', { reason: detail || code })
}

function cleanError(error: unknown): string {
  return error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error)
}

export function SkillProposalCard({ message, sessionId }: SkillProposalCardProps) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState<string | null>(null)
  const [review, setReview] = useState<SkillProposalReview | null>(null)
  const maySave = useRightsAllow('sessions:command', [sessionId, { type: 'skillProposalAction', action: 'save' }])
  const mayAct = useRightsAllow('sessions:command', [sessionId, { type: 'skillProposalAction', action: 'dismiss' }])
  const card = message.skillProposal
  if (!card) return null

  const send = async (action: SkillProposalAction, scope?: SkillProposalScope) => {
    if (!sessionId || busy !== null) return
    setBusy(scope ? `${action}:${scope}` : action)
    try {
      const result = await window.electronAPI.sessionCommand(sessionId, { type: 'skillProposalAction', messageId: message.id, action, ...(scope ? { scope } : {}) })
      if (action === 'review') setReview(result as unknown as SkillProposalReview)
    } catch (error) {
      toast.error(t('skillProposal.failed'), { description: cleanError(error) })
    } finally {
      setBusy(null)
    }
  }

  const settled = card.status === 'saved' || card.status === 'dismissed' || card.status === 'turnedOff'
  const button = (label: string, key: string, onClick: () => void, testId: string, variant: 'primary' | 'secondary' | 'ghost' = 'secondary') => (
    <Button size="sm" variant={variant} disabled={!sessionId || busy !== null} onClick={onClick} data-testid={testId}>
      {busy === key && <Spinner className="text-caption" />}
      {label}
    </Button>
  )

  return (
    <div
      role="group"
      aria-label={t('skillProposal.actions')}
      data-testid="skill-proposal"
      data-kind={card.kind}
      data-name={card.name}
      data-status={card.status}
      className="my-1 rounded-lg bg-raised p-3 shadow-elev-1"
    >
      <div className="flex items-start gap-1.5">
        <Sparkles aria-hidden className="mt-0.5 size-3.5 shrink-0 text-tertiary" />
        <p className="min-w-0 text-copy text-foreground break-words" data-testid="skill-proposal-line">
          <TextWithCode text={t('skillProposal.line', { name: card.name, description: card.description })} />
        </p>
      </div>
      {card.kind === 'update' && (
        <p className="ml-5 mt-0.5 text-label-sm text-tertiary">{t('skillProposal.updateNote')}</p>
      )}

      <div className="ml-5 mt-2.5 flex flex-wrap gap-2">
        {mayAct && button(t('skillProposal.review'), 'review', () => void send('review'), 'skill-proposal-review', 'ghost')}
        {!settled && maySave && card.saveTo.map((scope, index) => (
          <React.Fragment key={scope}>
            {button(t(SAVE_LABEL_KEYS[scope]), `save:${scope}`, () => void send('save', scope), `skill-proposal-save-${scope}`, index === 0 ? 'primary' : 'secondary')}
          </React.Fragment>
        ))}
        {!settled && mayAct && button(t('skillProposal.dismiss'), 'dismiss', () => void send('dismiss'), 'skill-proposal-dismiss')}
        {card.status !== 'turnedOff' && maySave && button(t('skillProposal.turnOff'), 'turnOff', () => void send('turnOff'), 'skill-proposal-turn-off', 'ghost')}
      </div>

      {card.status !== 'pending' && (
        <p
          role="status"
          data-testid="skill-proposal-status"
          className={cn('ml-5 mt-2 text-label break-words', card.status === 'failed' ? 'text-destructive' : 'text-secondary')}
        >
          {card.status === 'saved' && t('skillProposal.saved', { path: card.savedPath ?? card.name })}
          {card.status === 'dismissed' && t('skillProposal.dismissed')}
          {card.status === 'turnedOff' && t('skillProposal.turnedOff')}
          {card.status === 'failed' && errorText(t, card.error ?? '', card.name)}
        </p>
      )}

      {review && <SkillProposalReviewDialog name={card.name} kind={card.kind} review={review} onClose={() => setReview(null)} />}
    </div>
  )
}

/** The draft, read only: a new skill's SKILL.md, or an update beside the skill as it is now. */
function SkillProposalReviewDialog({ name, kind, review, onClose }: { name: string; kind: 'new' | 'update'; review: SkillProposalReview; onClose: () => void }) {
  const { t } = useTranslation()
  useRegisterModal(true, onClose)
  const asDiff = kind === 'update' && review.current !== undefined
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="sm:max-w-[760px]" data-testid="skill-proposal-review-dialog">
        <DialogHeader>
          <DialogTitle>{asDiff ? t('skillProposal.reviewDiffTitle', { name }) : t('skillProposal.reviewTitle', { name })}</DialogTitle>
          <DialogDescription>
            {asDiff ? t('skillProposal.reviewUpdate', { path: review.path ?? name }) : t('skillProposal.reviewNew')}
          </DialogDescription>
        </DialogHeader>
        {asDiff ? (
          <div className="max-h-[60vh] min-w-0 overflow-auto rounded-md border border-subtle" data-testid="skill-proposal-review-diff">
            <ShikiDiffViewer original={review.current!} modified={review.draft} filePath={`${name}/SKILL.md`} diffStyle="unified" />
          </div>
        ) : (
          <pre
            className="max-h-[60vh] min-w-0 overflow-auto whitespace-pre-wrap break-words rounded-md border border-subtle bg-background p-3 font-mono text-label-sm text-foreground"
            data-testid="skill-proposal-review-draft"
          >
            {review.draft}
          </pre>
        )}
        <DialogFooter>
          <Button variant="secondary" onClick={onClose} data-testid="skill-proposal-review-close">{t('skillProposal.close')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
