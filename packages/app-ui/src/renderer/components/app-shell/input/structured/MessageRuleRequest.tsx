import { useEffect, useRef, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { EyeOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { AboutRules } from '@nexgile/shared/protocol'
import type { PermissionRequest as PermissionRequestType } from '../../../../../shared/types'
import type { PermissionResponse } from './types'
import { DECISION_ACTION, DecisionActions, DecisionBody, DecisionCard, DecisionDetails, DecisionFoot, DecisionHeader, DecisionPreview, DecisionSpacer } from './DecisionCard'

interface MessageRuleRequestProps {
  request: PermissionRequestType
  onResponse: (response: PermissionResponse) => void
  unstyled?: boolean
}

/** Where it stands, in words of its own; any other place has the plain sentence. */
const PLACES = ['message', 'attachment', 'file', 'command', 'source'] as const

/**
 * A rule of the organisation asks before something goes to a model (CTL-13): which rule, where it stands, and **Send it as it is** / **Keep it hidden**. What it
 * is about is never shown here: whoever answers sees it where it stands.
 */
export function MessageRuleRequest({ request, onResponse, unstyled = false }: MessageRuleRequestProps) {
  const { t } = useTranslation()
  const { names = [], place = 'other', about } = request.messageRules ?? {}
  const where = PLACES.find((one) => one === place) ?? 'other'
  return (
    <MessageRuleCard
      names={names} where={t(`chat.hidden.ask.place.${where}`)} about={about} foot={t('chat.hidden.ask.foot')} standalone={!unstyled}
      onAnswer={(allowed) => onResponse({ type: 'permission', allowed, alwaysAllow: false })}
    />
  )
}

/** What a refused send says of the rules that ask first (`MESSAGE_RULE_ASKS`); null: it failed for another reason. */
export function askedByRules(error: unknown): { of: string; names: string[] } | null {
  const { code, data } = (error ?? {}) as { code?: unknown; data?: { of?: unknown; rules?: unknown } }
  return code === 'MESSAGE_RULE_ASKS' && typeof data?.of === 'string' ? { of: data.of, names: String(data.rules ?? '').split('\n').filter(Boolean) } : null
}

/**
 * The same question before words are sent: they wait in their box, and the answer sends them. It takes the focus, on no button: the next Tab is the first answer,
 * another Enter sends nothing, and Escape goes back to the words.
 */
export function MessageRuleBeforeSend({ asked, onAnswer, onCancel }: { asked: { of: string; names: string[] }; onAnswer: (said: AboutRules) => void; onCancel: () => void }) {
  const { t } = useTranslation()
  const card = useRef<HTMLDivElement>(null)
  useEffect(() => card.current?.focus(), [asked.of])
  // Safari leaves the caret in the box when the focus goes, and writes there what is typed here: another Enter was an empty line in the words, which took the question away
  useEffect(() => {
    const keepWords = (event: Event) => { if (card.current?.contains(document.activeElement)) event.preventDefault() }
    document.addEventListener('beforeinput', keepWords, true)
    return () => document.removeEventListener('beforeinput', keepWords, true)
  }, [])
  return <MessageRuleCard cardRef={card} names={asked.names} where={t('chat.hidden.ask.place.unsent')} standalone onAnswer={(goesOn) => onAnswer({ of: asked.of, goesOn })} onCancel={onCancel} />
}

interface MessageRuleCardProps {
  names: string[]
  where: string
  about?: string
  foot?: string
  standalone: boolean
  /** It can have the focus itself. */
  cardRef?: Ref<HTMLDivElement>
  onAnswer: (goesOn: boolean) => void
  onCancel?: () => void
}

function MessageRuleCard({ names, where, about, foot, standalone, cardRef, onAnswer, onCancel }: MessageRuleCardProps) {
  const { t } = useTranslation()
  const title = t('chat.hidden.ask.title', { count: names.length, names: names.map((name) => `“${name}”`).join(', ') })
  return (
    <DecisionCard
      ref={cardRef} tone="info" standalone={standalone} data-testid="message-rule-card" className={cardRef ? 'outline-none focus-visible:ring-2 focus-visible:ring-accent' : undefined}
      {...(cardRef && { role: 'group', 'aria-label': `${title}. ${where}`, tabIndex: -1 })}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !onCancel) return
        event.stopPropagation()
        onCancel()
      }}
    >
      <DecisionBody>
        <DecisionHeader tone="info" icon={<EyeOff />} title={title} />
        <DecisionDetails>
          <p className="m-0">{where}</p>
          {about && <DecisionPreview className="max-h-40" data-testid="message-rule-about">{about}</DecisionPreview>}
        </DecisionDetails>
      </DecisionBody>
      <DecisionActions>
        <Button type="button" variant="primary" size="lg" className={DECISION_ACTION} data-testid="message-rule-send" onClick={() => onAnswer(true)}>
          {t('chat.hidden.ask.send')}
        </Button>
        {onCancel && (
          <Button type="button" variant="ghost" size="lg" className={DECISION_ACTION} data-testid="message-rule-cancel" onClick={onCancel}>
            {t('common.cancel')}
          </Button>
        )}
        <DecisionSpacer />
        <Button type="button" variant="ghost" size="lg" className={DECISION_ACTION} data-testid="message-rule-hide" onClick={() => onAnswer(false)}>
          {t(onCancel ? 'chat.hidden.ask.sendHidden' : 'chat.hidden.ask.hide')}
        </Button>
      </DecisionActions>
      {foot && <DecisionFoot>{foot}</DecisionFoot>}
    </DecisionCard>
  )
}
