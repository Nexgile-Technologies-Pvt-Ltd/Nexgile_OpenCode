import { Circle, CircleCheck, CircleDashed, CircleDot, CircleEllipsis, CirclePause, CircleSlash, type LucideIcon } from 'lucide-react'
import type { WorkItemStatus } from '@nexgile/platform-client'

/** A sign for each state of a work item. Each has a shape of its own, for whoever cannot tell its colour. */
export const STATUS_ICONS: Readonly<Record<WorkItemStatus, LucideIcon>> = { backlog: CircleDashed, ready: Circle, blocked: CirclePause, in_progress: CircleDot, in_review: CircleEllipsis, done: CircleCheck, canceled: CircleSlash }
