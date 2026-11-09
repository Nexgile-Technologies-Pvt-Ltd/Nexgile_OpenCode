/**
 * Labels and session statuses shared by playground demos (sub-sessions).
 */

import type { LabelConfig } from '@nexgile/shared/labels'
import type { SessionStatus } from '@/config/session-status-config'
import * as React from 'react'
import { Circle } from 'lucide-react'

export const MOCK_LABELS: LabelConfig[] = [
  { id: 'feature', name: 'Feature', color: { light: '#10B981', dark: '#34D399' } },
  { id: 'bug', name: 'Bug', color: { light: '#EF4444', dark: '#F87171' } },
  { id: 'priority', name: 'Priority', color: { light: '#F59E0B', dark: '#FBBF24' }, valueType: 'number' },
  { id: 'design', name: 'Design', color: { light: '#8B5CF6', dark: '#A78BFA' } },
]

export const MOCK_SESSION_STATUSES: SessionStatus[] = [
  {
    id: 'todo',
    label: 'Todo',
    resolvedColor: 'var(--muted-foreground)',
    icon: React.createElement(Circle, { className: 'h-3.5 w-3.5', strokeWidth: 1.5 }),
    iconColorable: true,
    category: 'open',
  },
  {
    id: 'in-progress',
    label: 'In Progress',
    resolvedColor: 'var(--info)',
    icon: React.createElement(Circle, { className: 'h-3.5 w-3.5', strokeWidth: 1.5 }),
    iconColorable: true,
    category: 'open',
  },
  {
    id: 'needs-review',
    label: 'Needs Review',
    resolvedColor: 'var(--warning)',
    icon: React.createElement(Circle, { className: 'h-3.5 w-3.5', strokeWidth: 1.5 }),
    iconColorable: true,
    category: 'open',
  },
  {
    id: 'done',
    label: 'Done',
    resolvedColor: 'var(--success)',
    icon: React.createElement(Circle, { className: 'h-3.5 w-3.5', strokeWidth: 1.5 }),
    iconColorable: true,
    category: 'closed',
  },
]

