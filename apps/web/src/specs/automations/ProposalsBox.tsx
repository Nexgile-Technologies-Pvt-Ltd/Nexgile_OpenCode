/**
 * LRN-5: the box **The agents learned something** on **Automations** and **Skills** (docs/specs/skills.md, "Deciding about a proposal"): what
 * **Improve our skills** proposes, each with one sentence, the lines it changes and the buttons that decide. Decided ones are a press away, with
 * **Go back** for thirty days and, two weeks later, whether it helped.
 *
 * With nothing to decide the box says so on Automations, where the nightly run is switched on, and is not there on Skills. At its foot there:
 * which skills are used most (LRN-2).
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight } from 'lucide-react'
import type { SkillProposalSummary } from '@nexgile/platform-client'
import { serverNow } from '../../server-clock'
import { SecondaryButton } from '../../pages/page-parts'
import { codeOf } from '../../shell/errors'
import { useMoreAgain } from '../../shell/kept-place'
import { useWhoCan } from '../components/only-read'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useSheet } from '../components/sheet-address'
import { SPECS_LINK } from '../components/specs-styles'
import { useOwnRoleChange } from '../design-docs/links-store'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { automationPath } from '../paths'
import { UsedMostFoot } from '../skills/UsedMost'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { DECIDED_PAGE_SIZE, proposalOfSheet, waitingOf, type ProposalPlace } from './proposals-model'
import { ProposalCard } from './ProposalParts'
import { ProposalSheets } from './ProposalSheets'
import { useProposals, type Proposals } from './use-proposals'

const SMALL = 'min-h-8 px-3 py-1 text-label-sm max-sm:min-h-11 pointer-coarse:min-h-11'

export interface ProposalsBoxProps {
  org: { orgId: string; slug: string }
  project: { id: string; key: string }
  client: SpecsClient
  /**
   * On Automations: whether **Improve our skills** is set up, and whether it is on. `onSetUp` goes to where it is set up, for who may do it.
   * Absent: this page does not say anything when nothing waits.
   */
  learns?: { automationId: string | null; isOn: boolean; onSetUp: (() => void) | null }
  /** Something in the project was changed here. */
  onDecided?(): void
  className?: string
}

export function ProposalsBox({ org, project, client, learns, onDecided, className = '' }: ProposalsBoxProps) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const id = useId()
  const sheet = useSheet()
  const proposals = useProposals(client, org.orgId, project.id, onDecided)
  const at: ProposalPlace = { orgSlug: org.slug, projectKey: project.key }
  const { list, before } = proposals
  const now = serverNow()
  const items = list.status === 'ready' ? list.items : []
  const canDecide = list.status === 'ready' && list.canDecide
  const waiting = waitingOf(items)
  const isQuiet = learns === undefined && (list.status === 'loading' || (list.status === 'ready' && items.length === 0) || (list.status === 'error' && codeOf(list.error) === 'feature_disabled'))
  // what a press in the sheet came to is said there, and not a second time on the card behind it
  const open = proposalOfSheet(sheet)?.id
  const onCard = (p: SkillProposalSummary): Proposals => (p.id === open ? { ...proposals, problems: {} } : proposals)
  const sheets = <ProposalSheets sheet={sheet} proposals={proposals} neighbours={[...items, ...before]} canDecide={canDecide} orgId={org.orgId} projectId={project.id} at={at} now={now} client={client} />
  if (isQuiet) return <>{learns === undefined && list.status === 'loading' && <div data-answer-waits="" />}{sheets}</>
  return (
    <>
      <section aria-labelledby={id} className={`flex min-w-0 flex-col gap-3 rounded-xl border border-accent/40 bg-raised px-4 py-4 shadow-lift-1 sm:px-5 ${className}`} data-proposals={list.status} data-proposals-waiting={waiting}>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h2 id={id} className="text-label-lg font-semibold">{t(items.length > 0 ? 'specs.automations.learned.heading' : 'specs.automations.learned.headingNone')}</h2>
          {waiting > 0 && <span className="inline-flex shrink-0 items-center rounded-md border border-transparent bg-kind-unclear-tint px-2 py-0.5 text-label-sm font-medium text-kind-unclear" data-proposals-count={waiting}>{t('specs.automations.learned.count', { count: waiting })}</span>}
        </div>
        <p className="text-label-sm text-foreground/75">{who(list.status === 'ready' && !canDecide ? 'specs.automations.learned.aboutRead' : 'specs.automations.learned.about')}</p>
        {list.status === 'loading' && <SkeletonRows rows={3} label={t('specs.automations.learned.loading')} />}
        {list.status === 'error' && <SpecsProblemNotice problem={specsProblem(list.error)} onRetry={() => void proposals.reload()} />}
        {items.length > 0 && (
          <ul aria-labelledby={id} className="flex min-w-0 flex-col gap-2.5" data-proposals-list="">
            {items.map((p) => (
              <ProposalCard key={p.id} proposal={p} canDecide={canDecide} at={at} now={now} proposals={onCard(p)} />
            ))}
          </ul>
        )}
        {list.status === 'ready' && items.length === 0 && learns && <Nothing learns={learns} at={at} />}
        {list.status === 'ready' && <Before orgId={org.orgId} projectId={project.id} client={client} at={at} now={now} proposals={proposals} onCard={onCard} canDecide={canDecide} here={items} />}
        {learns && <UsedMostFoot org={org} project={project} client={client} />}
      </section>
      {sheets}
    </>
  )
}

function Nothing({ learns, at }: { learns: NonNullable<ProposalsBoxProps['learns']>; at: ProposalPlace }) {
  const { t } = useTranslation()
  const { automationId, isOn, onSetUp } = learns
  return (
    <div className="flex min-w-0 flex-col items-start gap-2 text-label-sm" data-proposals-empty={isOn ? 'on' : automationId ? 'off' : 'not_set_up'}>
      <p>{t(isOn ? 'specs.automations.learned.empty.on' : automationId ? 'specs.automations.learned.empty.off' : 'specs.automations.learned.empty.notSetUp')}</p>
      {automationId ? (
        <ShellLink href={automationPath(at.orgSlug, at.projectKey, automationId)} className={SPECS_LINK}>{t('specs.automations.learned.empty.open')}</ShellLink>
      ) : (
        onSetUp && <SecondaryButton className={SMALL} onClick={onSetUp}>{t('specs.automations.learned.empty.setUp')}</SecondaryButton>
      )}
    </div>
  )
}

/** The decided ones, read when somebody opens them. */
function Before({ orgId, projectId, client, at, now, proposals, onCard, canDecide, here }: { orgId: string; projectId: string; client: SpecsClient; at: ProposalPlace; now: number; proposals: Proposals; onCard(p: SkillProposalSummary): Proposals; canDecide: boolean; here: readonly SkillProposalSummary[] }) {
  const { t } = useTranslation()
  const [isOpen, setIsOpen] = useState(false)
  const [state, setState] = useState<{ status: 'closed' | 'loading' | 'ready' } | { status: 'error'; problem: SpecsProblem }>({ status: 'closed' })
  const [cursor, setCursor] = useState<string | null>(null)
  const newest = useRef(0)
  const { before: items, setBefore } = proposals
  const latest = useRef(items)
  latest.current = items
  const read = useCallback(
    async (from: string | null) => {
      const mine = ++newest.current
      setState({ status: 'loading' })
      try {
        const page = await client.call('specs.skillProposals.list', { params: { orgId, projectId }, query: { state: 'decided', limit: DECIDED_PAGE_SIZE, ...(from ? { cursor: from } : {}) } })
        if (mine !== newest.current) return
        const kept = from ? latest.current : []
        setBefore([...kept, ...page.items.filter((p) => !kept.some((k) => k.id === p.id))])
        setCursor(page.nextCursor)
        setState({ status: 'ready' })
      } catch (error) {
        if (mine === newest.current) setState({ status: 'error', problem: specsProblem(error) })
      }
    },
    [client, orgId, projectId, setBefore],
  )
  useEffect(() => () => void newest.current++, [])
  useMoreAgain('proposals-before', state.status === 'ready' ? items.length : null, cursor !== null ? () => void read(cursor) : null)
  // another role has other buttons
  useOwnRoleChange(orgId, projectId, () => void (isOpen && read(null)))
  // what was decided on this page a moment ago stands above
  const shown = items.filter((p) => !here.some((h) => h.id === p.id))
  return (
    <details
      className="group min-w-0"
      open={isOpen}
      onToggle={(event) => {
        const opens = event.currentTarget.open
        if (opens === isOpen) return
        setIsOpen(opens)
        if (opens) void read(null)
      }}
      data-proposals-before=""
    >
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded-sm text-label-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent max-sm:min-h-11 pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-foreground/70 group-open:rotate-90 rtl:rotate-180" />
        {t('specs.automations.learned.before.title')}
      </summary>
      <div className="flex min-w-0 flex-col gap-2.5 pt-2.5">
        {shown.length > 0 && (
          <ul aria-label={t('specs.automations.learned.before.title')} className="flex min-w-0 flex-col gap-2.5">
            {shown.map((p) => (
              <ProposalCard key={p.id} proposal={p} canDecide={canDecide} at={at} now={now} proposals={onCard(p)} />
            ))}
          </ul>
        )}
        {state.status === 'loading' && <SkeletonRows rows={2} label={t('specs.automations.learned.before.loading')} />}
        {state.status === 'error' && <SpecsProblemNotice problem={state.problem} onRetry={() => void read(cursor)} />}
        {state.status === 'ready' && shown.length === 0 && <p className="text-label-sm text-foreground/75" data-proposals-before-empty="">{t('specs.automations.learned.before.empty')}</p>}
        {state.status === 'ready' && cursor && <SecondaryButton className={`self-start ${SMALL}`} onClick={() => void read(cursor)}>{t('specs.automations.learned.before.more')}</SecondaryButton>}
      </div>
    </details>
  )
}
