/** The sign of a start by its group (AUT-2). It only helps the eye: the words beside it say the same. */
import { BadgeCheck, Bell, ChartLine, Clock, FileText, Flag, FlaskConical, GitBranch, Link2, MessageSquare, SquareCheck, Zap, type LucideIcon } from 'lucide-react'
import { TRIGGER_CATALOGUE, type TriggerGroup, type TriggerType } from '@nexgile/platform-client'

const ICONS: Readonly<Record<TriggerGroup, LucideIcon>> = { time: Clock, outside: Link2, messages: MessageSquare, numbers: ChartLine, alarms: Bell, tickets: Flag, code: GitBranch, documents: FileText, work: SquareCheck, tests: FlaskConical, approvals: BadgeCheck }

export function TriggerIcon({ type, className = '' }: { type: string; className?: string }) {
  const Icon = Object.hasOwn(TRIGGER_CATALOGUE, type) ? ICONS[TRIGGER_CATALOGUE[type as TriggerType].group] : Zap
  return <Icon aria-hidden className={`size-4 shrink-0 ${className}`} />
}
