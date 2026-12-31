/**
 * DOC-7: what a new chat offers on the pages of the specification: to write it for a new product, for code that exists, to put it in
 * order, and to bring it up to date after a change. Each puts its request in the question box, where the person adds what they know and
 * sends it: nothing goes by itself. Beside a one-page summary (PGE-7) it offers what can be asked of one. WHL-6: where `specs.full_depth` is
 * on, what exists is written down on a page of its own, so that card leads there and asks nothing in the chat.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Boxes, Code2, FolderTree, PencilLine, Presentation, RefreshCw, Shrink, type LucideIcon } from 'lucide-react'
import type { AgentChatMessageContext } from '@nexgile/platform-client'
import { useFlag, useSetFlag } from '../../../shell/flags'
import { useOptionalCurrentOrg } from '../../../shell/OrgRoute'
import { ShellLink } from '../../../shell/ShellLink'
import { recoveryPath } from '../../paths'
import { START_SAYS, START_TITLE } from '../../recovery/start-words'
import { SUMMARY_STARTERS } from '../../summaries/model'
import { useIsOnePageOpen } from '../../summaries/open-page'

interface Starter {
  id: string
  icon: LucideIcon
  title: string
  detail: string
  request: string
}

/** Literal keys, so that the i18n checks find them. */
export const SPEC_STARTERS: readonly Starter[] = [
  { id: 'new', icon: Boxes, title: 'specs.agent.starters.new.title', detail: 'specs.agent.starters.new.detail', request: 'specs.agent.starters.new.request' },
  { id: 'existing', icon: Code2, title: 'specs.agent.starters.existing.title', detail: 'specs.agent.starters.existing.detail', request: 'specs.agent.starters.existing.request' },
  { id: 'order', icon: FolderTree, title: 'specs.agent.starters.order.title', detail: 'specs.agent.starters.order.detail', request: 'specs.agent.starters.order.request' },
  { id: 'change', icon: PencilLine, title: 'specs.agent.starters.change.title', detail: 'specs.agent.starters.change.detail', request: 'specs.agent.starters.change.request' },
]

/** DPH-7: a new product gets one page for each feature where `specs.full_depth` is on, and no spec beside it. */
export const ONE_PAGE_STARTERS: readonly Starter[] = SPEC_STARTERS.map((one) => (one.id === 'new' ? { ...one, detail: 'specs.onePage.starter.detail', request: 'specs.onePage.starter.request' } : one))

const SUMMARY_ICONS: Readonly<Record<(typeof SUMMARY_STARTERS)[number]['id'], LucideIcon>> = { shorter: Shrink, board: Presentation, update: RefreshCw }

const PAGES: ReadonlySet<string> = new Set(['specs', 'product', 'design'])

/** Whether the person looks at the specification: its tabs, or one of its documents. */
export function offersStarters(context: AgentChatMessageContext | null | undefined): boolean {
  if (!context) return false
  return context.kind === 'document' || (context.kind === 'page' && PAGES.has(context.page))
}

/** The box's text once a starter was pressed: its request, then what the person had typed. */
export const starterDraft = (request: string, typed: string): string => (typed.trim() && !typed.startsWith(request.trim()) ? `${request.trimEnd()} ${typed.trim()}` : typed.trim() ? typed : request)

const CARD = 'flex h-full w-full min-w-0 items-start gap-2.5 rounded-lg border border-border bg-raised px-3 py-2 text-start hover:border-accent/40 hover:bg-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** `place`: where the chat is asked; null: nowhere that has pages. */
export function SpecStarters({ draft, place, onDraft }: { draft: string; place: { orgSlug: string; projectKey: string } | null; onDraft(text: string): void }) {
  const { t } = useTranslation()
  const headingId = useId()
  const isOnePage = useIsOnePageOpen()
  const orgId = useOptionalCurrentOrg()?.orgId ?? null
  const isInDepth = useSetFlag('specs.full_depth', orgId)
  const hasRuns = useFlag('specs.recovery_runs', orgId)
  const startHref = isInDepth && hasRuns && place ? recoveryPath(place.orgSlug, place.projectKey) : null
  const starters: readonly Starter[] = isOnePage ? SUMMARY_STARTERS.map((one) => ({ ...one, icon: SUMMARY_ICONS[one.id] })) : isInDepth ? ONE_PAGE_STARTERS : SPEC_STARTERS
  const inside = (Icon: LucideIcon, title: string, detail: string) => (
    <>
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-accent" />
      <span className="flex min-w-0 flex-col">
        <span className="break-words text-label-sm font-medium">{t(title)}</span>
        <span className="break-words text-label-sm text-foreground/70">{t(detail)}</span>
      </span>
    </>
  )
  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-2" data-spec-starters="">
      <h3 id={headingId} className="text-label-sm font-medium">
        {t(isOnePage ? 'specs.summary.starters.title' : 'specs.agent.starters.title')}
      </h3>
      <ul className="grid min-w-0 gap-1.5 sm:max-md:grid-cols-2">
        {starters.map(({ id, icon, title, detail, request }) => (
          <li key={id} className="min-w-0">
            {id === 'existing' && startHref
              ? <ShellLink href={startHref} className={CARD} data-spec-starter={id}>{inside(icon, START_TITLE, START_SAYS)}</ShellLink>
              : <button type="button" onClick={() => onDraft(starterDraft(t(request), draft))} className={CARD} data-spec-starter={id}>{inside(icon, title, detail)}</button>}
          </li>
        ))}
      </ul>
    </section>
  )
}
