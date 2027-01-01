/**
 * GitAccountCard: a commit, a push or a pull request waits for the person's account at a Git server (PRQ-6), since the
 * organisation puts these in the name of whoever works, or lets agents push only what that person may push themselves (CTL-5). The button leads to the page where they link it; the chat then goes on
 * by itself. Somebody else in the workspace reads for whom it waits, as no other account helps.
 */
import { useTranslation } from 'react-i18next'
import { ExternalLink, KeyRound } from 'lucide-react'
import type { GitAccountCard as Card } from '@nexgile/core/types'
import { GIT_SERVER_NAMES } from '@nexgile/shared/git/person-git'
import { Button } from '@/components/ui/button'
import { useMemberId } from '@/host'

export function GitAccountCard({ card }: { card: Card }) {
  const { t } = useTranslation()
  const memberId = useMemberId()
  const server = GIT_SERVER_NAMES[card.provider]
  const isMine = card.person.id === memberId
  const line = (): string => {
    if (card.status === 'linked') return t('gitAccountCard.linked', { server })
    if (!isMine && card.person.name) return t(card.isBots ? 'gitAccountCard.waitsToPush' : 'gitAccountCard.waitsFor', { server, name: card.person.name })
    if (!isMine) return t(card.isBots ? 'gitAccountCard.waitsToPushForSomebody' : 'gitAccountCard.waitsForSomebody', { server })
    if (card.needs === 'not_linked') return t(card.isBots ? 'gitAccountCard.linkToPush' : 'gitAccountCard.link', { server })
    return card.needs === 'sso' ? t('gitAccountCard.linkForSso', { server }) : t('gitAccountCard.linkAgain', { server })
  }
  return (
    <div role="status" data-testid="git-account-card" data-status={card.status} data-needs={card.needs} className="my-1 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-raised p-3 shadow-elev-1">
      <KeyRound aria-hidden className="size-3.5 shrink-0 text-tertiary" />
      <p className="min-w-0 flex-1 basis-60 text-copy text-foreground break-words">{line()}</p>
      {isMine && card.status === 'waiting' && (
        <Button size="sm" variant="primary" onClick={() => void window.electronAPI.openUrl(card.url)} data-testid="git-account-card-link">
          {card.needs === 'not_linked' ? t('gitAccountCard.linkButton') : t('gitAccountCard.linkAgainButton')}
          <ExternalLink aria-hidden className="size-3.5" />
        </Button>
      )}
    </div>
  )
}
