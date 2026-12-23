/** RUL-9: small pieces of the pages of old specs: the badges, and a document or a file by its name. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { OldSpecFinding, OldSpecPlanState, OldSpecVerdict } from '@nexgile/platform-client'
import { documentPath } from '../agent/chat/answer-changes'
import { ShellLink } from '../components/parts'
import { PLAN_STATE_KEYS, VERDICT_KEYS } from './model'

export interface Place {
  orgSlug: string
  projectKey: string
}

export const LINK = 'min-w-0 rounded-sm underline underline-offset-2 hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
const BADGE = 'inline-flex w-fit max-w-full shrink-0 items-center rounded border px-1.5 py-0.5 text-label-sm'
const LOOK = { plain: 'border-border text-foreground/80', going: 'border-info/50 bg-info-tint', good: 'border-border bg-accent-tint', bad: 'border-destructive/60 text-destructive' } as const
const STATE_LOOK = { draft: 'plain', running: 'going', paused: 'bad', stopped: 'plain', done: 'good' } as const satisfies Record<OldSpecPlanState, keyof typeof LOOK>
const VERDICT_LOOK = { differs: 'bad', agrees: 'good', nothing_covered: 'going', copy: 'plain', left_out: 'plain', failed: 'bad', waiting: 'plain' } as const satisfies Record<OldSpecVerdict, keyof typeof LOOK>

export function PlanBadge({ state }: { state: OldSpecPlanState }) {
  const { t } = useTranslation()
  return <span className={`${BADGE} ${LOOK[STATE_LOOK[state]]}`} data-old-specs-state={state}>{t(PLAN_STATE_KEYS[state])}</span>
}

export function VerdictBadge({ verdict }: { verdict: OldSpecVerdict }) {
  const { t } = useTranslation()
  return <span className={`${BADGE} ${LOOK[VERDICT_LOOK[verdict]]}`}>{t(VERDICT_KEYS[verdict])}</span>
}

export const Plain = ({ children }: { children: ReactNode }) => <span className={`${BADGE} ${LOOK.plain}`}>{children}</span>

type Today = NonNullable<NonNullable<OldSpecFinding['today']>['document']>

/** Today's document, with the spec it belongs to; a link where the app has a page for it. */
export function DocumentName({ document: d, at }: { document: Today; at: Place }) {
  const name = <span dir="auto">{d.specTitle ? `${d.specTitle}: ${d.title}` : d.title}</span>
  const href = documentPath({ documentId: d.id, kind: d.kind as never, name: d.name, specSlug: d.specSlug }, at)
  return href ? <ShellLink href={href} className={LINK}>{name}</ShellLink> : name
}
