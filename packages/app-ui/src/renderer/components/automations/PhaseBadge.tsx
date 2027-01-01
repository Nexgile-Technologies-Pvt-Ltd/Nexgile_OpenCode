/**
 * PhaseBadge
 *
 * Colored badge indicating the phase/timing of an automation trigger event.
 * Derives from getEventCategory() to avoid duplicating event classification.
 */

import { useTranslation } from 'react-i18next'
import { getEventCategory, type AutomationTrigger, type EventCategory } from './types'
import { Info_Badge, type BadgeColor } from '@/components/info'

const CATEGORY_BADGE: Record<EventCategory, { label: string; color: BadgeColor }> = {
  'scheduled':   { label: 'automations.phase.scheduled', color: 'success' },
  'agent-pre':   { label: 'automations.phase.before',    color: 'warning' },
  'agent-post':  { label: 'automations.phase.after',     color: 'success' },
  'agent-error': { label: 'automations.phase.onError',  color: 'destructive' },
  'label':       { label: 'automations.phase.event',     color: 'default' },
  'permission':  { label: 'automations.phase.event',     color: 'default' },
  'flag':        { label: 'automations.phase.event',     color: 'default' },
  'todo':        { label: 'automations.phase.event',     color: 'default' },
  'session':     { label: 'automations.phase.event',     color: 'default' },
  'other':       { label: 'automations.phase.event',     color: 'default' },
}

export interface PhaseBadgeProps {
  event: AutomationTrigger
  className?: string
}

export function PhaseBadge({ event, className }: PhaseBadgeProps) {
  const { t } = useTranslation()
  const category = getEventCategory(event)
  const badge = CATEGORY_BADGE[category]

  return (
    <Info_Badge color={badge.color} className={className}>
      {t(badge.label)}
    </Info_Badge>
  )
}
