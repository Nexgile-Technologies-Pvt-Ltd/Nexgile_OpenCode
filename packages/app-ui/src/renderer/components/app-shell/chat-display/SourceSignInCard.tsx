/**
 * SourceSignInCard: the agent asks a source in which people sign in with their own account, and the person whom the work is for has not (CTL-7,
 * docs/cloud/personal-sign-ins.md). They sign in here, or say that it goes on without; nobody else can answer it. The chat goes on by itself once they are
 * signed in, wherever they did it, so the card is for whoever is there, and the state is the chat's.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink, KeyRound } from 'lucide-react'
import { toast } from 'sonner'
import type { SourceSignInCard as Card } from '@nexgile/core/types'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { Spinner } from '@nexgile/ui'
import { Button } from '@/components/ui/button'
import { sourceSignInsOfHost, useMemberId, useRoleAllows } from '@/host'

/** As high as a thumb needs it, on a phone or where one presses with a finger. */
const THUMB = 'max-sm:min-h-11 pointer-coarse:min-h-11'

export function SourceSignInCard({ messageId, card, sessionId }: { messageId: string; card: Card; sessionId?: string }) {
  const { t } = useTranslation()
  const isMine = card.person.id === useMemberId()
  const mayAct = useRoleAllows(RPC_CHANNELS.sessions.COMMAND, [sessionId, { type: 'answerSourceSignIn', answer: 'without' }])
  const [isLeaving, setLeaving] = React.useState(false)
  const SignIn = sourceSignInsOfHost()?.SignIn ?? SignInAtAccount
  const source = card.source.name
  const name = card.person.name || t('sourceSignInCard.somebody')

  const answer = async (how: 'signed_in' | 'without') => {
    if (!sessionId || isLeaving) return
    if (how === 'without') setLeaving(true)
    try {
      await window.electronAPI.sessionCommand(sessionId, { type: 'answerSourceSignIn', messageId, answer: how })
    } catch (error) {
      toast.error(t('sourceSignInCard.failed'), { description: error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error) })
      setLeaving(false)
    }
  }

  if (card.status !== 'waiting') {
    const over: Record<Exclude<Card['status'], 'waiting'>, string> = {
      signed_in: t(isMine ? 'sourceSignInCard.signedIn' : 'sourceSignInCard.signedInOther', { source, name }),
      without: t('sourceSignInCard.without', { source }),
      over: t('sourceSignInCard.over', { source }),
    }
    return (
      <div role="status" data-testid="source-sign-in-card" data-status={card.status} className="my-1 flex items-start gap-1.5 text-label text-secondary">
        <KeyRound aria-hidden className="mt-0.5 size-3.5 shrink-0 text-tertiary" />
        <p className="min-w-0 break-words">{over[card.status]}</p>
      </div>
    )
  }

  const title = !isMine
    ? t('sourceSignInCard.waitsFor', { source, name })
    : card.person.name ? t(card.isAgain ? 'sourceSignInCard.titleAgain' : 'sourceSignInCard.title', { source, name })
      : t(card.isAgain ? 'sourceSignInCard.titleAgainYou' : 'sourceSignInCard.titleYou', { source })
  const text = !isMine ? t('sourceSignInCard.waitsForText') : t(card.isUnattended ? 'sourceSignInCard.textUnattended' : 'sourceSignInCard.text')
  return (
    <div role="group" aria-label={title} data-testid="source-sign-in-card" data-status="waiting" data-mine={isMine} className="my-1 rounded-lg border border-[color:var(--info-border)] bg-info-tint p-3">
      <div role="status">
        <p className="text-copy font-medium text-foreground break-words">{title}</p>
        <p className="mt-0.5 text-label text-secondary break-words">{text}</p>
      </div>
      {isMine && mayAct && sessionId && (
        <SignIn card={card} onSignedIn={() => void answer('signed_in')}>
          <Button size="sm" variant="secondary" className={THUMB} disabled={isLeaving} aria-label={t('sourceSignInCard.goOnWithoutOf', { source })} onClick={() => void answer('without')} data-testid="source-sign-in-without">
            {isLeaving && <Spinner className="text-caption" />}
            {t('sourceSignInCard.goOnWithout')}
          </Button>
        </SignIn>
      )}
    </div>
  )
}

/** Without a host that signs people in: their account opens in the browser, and the chat finds out by itself. */
function SignInAtAccount({ card, children }: { card: Card; children: React.ReactNode }) {
  const { t } = useTranslation()
  const source = card.source.name
  return (
    <div className="mt-2.5 flex flex-wrap gap-2">
      <Button size="sm" variant="primary" className={THUMB} aria-label={t(card.isAgain ? 'sourceSignInCard.signInAgainAt' : 'sourceSignInCard.signInAt', { source })} onClick={() => void window.electronAPI.openUrl(card.url)} data-testid="source-sign-in-open">
        {t(card.isAgain ? 'sourceSignInCard.signInAgain' : 'sourceSignInCard.signIn')}
        <ExternalLink aria-hidden className="size-3.5" />
      </Button>
      {children}
    </div>
  )
}
