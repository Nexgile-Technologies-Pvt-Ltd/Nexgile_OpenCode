/** Small pieces that the pages of the app store share (#1775). */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, CircleSlash, Hourglass, MessagesSquare, Undo2, type LucideIcon } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { Industry } from '@nexgile/agent-spec/app-store'
import type { StudioStoreArea, StudioStoreSummary } from '@nexgile/platform-client'
import { iconOf, KIND_ICONS } from '@nexgile/agent-picture/page'
import { formatNumber } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { Notice } from '../../pages/page-parts'
import type { OnShelf } from './shelf'
import { AREAS, INDUSTRY_WORDS, storeProblem } from './store-words'

const MARK = 'inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border bg-sunken px-2.5 py-0.5 text-label-sm font-medium'

export function AreaMark({ area }: { area: StudioStoreArea }) {
  const { t } = useTranslation()
  const { label, icon: Icon } = AREAS[area]
  return <span className={MARK} data-store-area={area}><Icon aria-hidden="true" className="size-4 shrink-0 text-accent" />{t(label)}</span>
}

export function IndustryMark({ industry }: { industry: Industry }) {
  const { t } = useTranslation()
  const { label, icon: Icon } = INDUSTRY_WORDS[industry]
  return <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-accent-tint px-2.5 py-0.5 text-label-sm font-medium text-accent" data-store-industry={industry}><Icon aria-hidden="true" className="size-4 shrink-0" />{t(label)}</span>
}

const STATES: Readonly<Record<'waiting' | 'refused' | 'withdrawn', { label: string; icon: LucideIcon; look: string }>> = {
  waiting: { label: 'studio.store.state.waiting', icon: Hourglass, look: 'border-[color:var(--info-solid)]' },
  refused: { label: 'studio.store.state.refused', icon: CircleSlash, look: 'border-destructive/40 text-destructive' },
  withdrawn: { label: 'studio.store.state.withdrawn', icon: Undo2, look: 'text-secondary' },
}

/** Nothing for what is approved and in the store: that is what everybody expects. */
export function StateMark({ of: { from } }: { of: OnShelf }) {
  const { t } = useTranslation()
  if (!('entry' in from)) return null
  const state = from.entry.withdrawn ? 'withdrawn' : from.version.state
  if (state === 'approved') return null
  const { label, icon: Icon, look } = STATES[state]
  return <span className={`${MARK} ${look}`} data-store-state={state}><Icon aria-hidden="true" className="size-4 shrink-0" />{t(label)}</span>
}

/** The service can know a kind of step that this page does not know yet. */
const isKind = (kind: string): kind is keyof typeof KIND_ICONS => Object.hasOwn(KIND_ICONS, kind)

/** The first steps as a line of signs, each with its kind and its title. `most`: how many of them. */
export function SmallFlow({ flow, most }: { flow: NonNullable<StudioStoreSummary['flow']>; most: number }) {
  const { t } = useTranslation()
  const shown = flow.steps.slice(0, most)
  const more = flow.more + flow.steps.length - shown.length
  return (
    <ol role="list" aria-label={t('studio.store.flow')} className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1.5 text-label-sm" data-small-flow={flow.workflow}>
      {shown.map(({ title, kind }, index) => {
        const Icon = iconOf(isKind(kind) ? kind : null)
        return (
          <li key={index} className="flex min-w-0 items-center gap-1">
            {index > 0 && <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-secondary rtl:rotate-180" />}
            <span className="inline-flex min-w-0 items-center gap-1.5 rounded-md border border-border bg-background px-2 py-1">
              <Icon aria-hidden="true" className="size-3.5 shrink-0 text-accent" />
              <span dir="auto" className="min-w-0 wrap-anywhere"><span className="sr-only">{isKind(kind) ? t(`studio.canvas.kind.${kind}`) : t('studio.canvas.kind.unknown', { kind })}: </span>{written(title)}</span>
            </span>
          </li>
        )
      })}
      {more > 0 && <li className="px-1 text-secondary">{t('studio.store.moreSteps', { count: more, number: formatNumber(more) })}</li>}
    </ol>
  )
}

/** The agents of a project that people talk with (#2087): such a project often has no flow. */
export function TalksWith({ agents }: { agents: readonly string[] }) {
  const { t } = useTranslation()
  return (
    <p className="flex min-w-0 items-start gap-1.5 text-label-sm" data-store-talks={agents.length}>
      <MessagesSquare aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent" />
      <span dir="auto" className="min-w-0 wrap-anywhere">{t('studio.store.talks', { names: agents.map((name) => written(name)).join(', ') })}</span>
    </p>
  )
}

/** Why something did not work: a sentence of the store in the page, and a lost connection as everywhere else. */
export function Refused({ error, children, problemOf = storeProblem }: { error: unknown; children?: ReactNode; problemOf?: typeof storeProblem }) {
  const { t } = useTranslation()
  if (error === null) return null
  const problem = problemOf(t, error)
  if (problem.isRefusal) return <Notice><p data-store-refused={problem.key}>{t(problem.key, problem.values)}</p>{children}</Notice>
  return problem.silent ? null : <RequestError problem={problem} />
}
