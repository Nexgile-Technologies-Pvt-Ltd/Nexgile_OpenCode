import type { TFunction } from 'i18next'
import { EyeOff } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { MessageUnderRules } from '@nexgile/core'
import { cn } from '../../lib/utils'
import { Tooltip, TooltipContent, TooltipTrigger } from '../tooltip'

/** What the organisation's rules for what goes to a model did with something (CTL-13), in one or two sentences: the rule, and whom to ask. */
function words({ did, rules, contact }: MessageUnderRules, t: TFunction): string | null {
  if (rules.length === 0) return null
  const said = t(`chat.hidden.note.${did}`, { count: rules.length, names: rules.map((name) => `“${name}”`).join(', ') })
  return contact && did !== 'let_through' ? `${said} ${t('chat.hidden.whomToAsk', { contact })}` : said
}

/** Under a message. Of one that was refused the chat says it by itself. */
export function UnderRulesNote({ underRules, className }: { underRules: MessageUnderRules; className?: string }) {
  const { t } = useTranslation()
  const said = underRules.did === 'refused' ? null : words(underRules, t)
  if (!said) return null
  return (
    <p className={cn('m-0 flex items-start gap-1.5 text-caption text-tertiary', className)} data-testid="message-under-rules" data-did={underRules.did}>
      <EyeOff aria-hidden className="mt-0.5 size-3 shrink-0" />
      <span className="min-w-0 break-words">{said}</span>
    </p>
  )
}

/** In the row of a step: a sign with the sentence behind it. */
export function UnderRulesMark({ underRules }: { underRules: MessageUnderRules }) {
  const { t } = useTranslation()
  const said = words(underRules, t)
  if (!said) return null
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span role="img" aria-label={said} data-testid="step-under-rules" data-did={underRules.did}><EyeOff aria-hidden className="size-3.5" /></span>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-[400px]">{said}</TooltipContent>
    </Tooltip>
  )
}
