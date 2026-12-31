import { useTranslation } from 'react-i18next'
import { EyeOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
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
  const answer = (allowed: boolean) => onResponse({ type: 'permission', allowed, alwaysAllow: false })

  return (
    <DecisionCard tone="info" standalone={!unstyled} data-testid="message-rule-card">
      <DecisionBody>
        <DecisionHeader tone="info" icon={<EyeOff />} title={t('chat.hidden.ask.title', { count: names.length, names: names.map((name) => `“${name}”`).join(', ') })} />
        <DecisionDetails>
          <p className="m-0">{t(`chat.hidden.ask.place.${where}`)}</p>
          {about && <DecisionPreview className="max-h-40" data-testid="message-rule-about">{about}</DecisionPreview>}
        </DecisionDetails>
      </DecisionBody>
      <DecisionActions>
        <Button variant="primary" size="lg" className={DECISION_ACTION} data-testid="message-rule-send" onClick={() => answer(true)}>
          {t('chat.hidden.ask.send')}
        </Button>
        <DecisionSpacer />
        <Button variant="ghost" size="lg" className={DECISION_ACTION} data-testid="message-rule-hide" onClick={() => answer(false)}>
          {t('chat.hidden.ask.hide')}
        </Button>
      </DecisionActions>
      <DecisionFoot>{t('chat.hidden.ask.foot')}</DecisionFoot>
    </DecisionCard>
  )
}
