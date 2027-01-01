/**
 * DPH-7: from the page of a feature to its work items and to Cowork, without a spec beside it: the card that says what comes next, and the
 * fact that says how far the work is. Behind `specs.full_depth`: `on` false reads nothing and draws nothing.
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { FeatureNext, SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useSession } from '../../shell/session'
import { askAtOnce } from '../agent/ask-at-once'
import { canCancel, type AgentProblem } from '../agent/model'
import { agentJobStoreFor, type AgentJobState, type AgentJobStore } from '../agent/store'
import { ShellLink } from '../components/parts'
import { useDocumentAlerts, type DocumentAlert } from '../editor/DocumentAlerts'
import type { Fact } from '../editor/FactsLine'
import { useClosedAlert } from '../editor/closed-alerts'
import type { WorksInside } from '../feature-designs/HowItWorksInside'
import { useQuietRead } from '../feature-rules/useQuietRead'
import { useAgentDrafts } from '../help/useAskAgent'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { NewWorkItemDialog } from '../items/NewWorkItem'
import { statusLabel } from '../items/statuses'
import { designDocPath, specPath, workItemPath } from '../paths'
import { projectAllows, seesLess } from '../permissions'
import { FactList, FACTS_LISTED, type T } from '../product-docs/facts'
import { useProjectPeople } from '../project-people'
import type { SpecsProblem } from '../specs-errors'
import { nextCard, nextCardKey, type NextCard } from './next-card'
import { useOnePair } from './useFeaturePairs'

/** The built-in skill that makes work items of a page. */
export const WORK_ITEMS_SOURCE = 'builtin/extract-work-items'
/** Good to know: whatever is wrong with the page comes first. */
const WEIGHT = 10

const LINK = 'rounded-sm underline underline-offset-2 wrap-anywhere focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

export interface FeatureNextInput {
  on: boolean
  client: SpecsClient
  org: CurrentOrg
  project: SpecProjectDetail
  feature: { id: string; title: string }
  /** How it works inside, and what has the agent write that. */
  inside: Pick<WorksInside, 'design' | 'write' | 'problem' | 'isAsked' | 'refresh'>
}

export function useFeatureNext({ on, client, org, project, feature, inside }: FeatureNextInput): { fact: Fact | null; dialog: React.ReactNode } {
  const { t } = useTranslation()
  const { orgId, slug: orgSlug } = org
  const [isWriting, setWriting] = useState(false)
  const drafts = useAgentDrafts(orgId, project)
  const read = useCallback(async (): Promise<FeatureNext | null> => (on ? client.call('specs.features.next', { params: { orgId, documentId: feature.id } }) : null), [client, feature.id, on, orgId])
  const { state } = useQuietRead(read, orgId, on ? project.id : null)
  const next = state.status === 'ready' ? state.value : null
  const card = next && nextCard(next, inside.design, { edits: projectAllows(project, 'document.edit'), seesAll: !seesLess(project), makesItems: projectAllows(project, 'workItem.write'), agentDrafts: drafts, askedDesign: inside.isAsked })
  const [isClosed, close] = useClosedAlert(nextCardKey(feature.id, card))
  const pair = useOnePair({ org, project, client, featureId: feature.id })
  const writing = useDesignJob(client, orgId, project, card?.kind === 'design' && card.state === 'running' ? card.design.documentId : null, inside.refresh)
  const ask = () =>
    askAtOnce({
      orgId, projectId: project.id, request: t('specs.onePage.next.askWorkItems', { title: feature.title }), source: WORK_ITEMS_SOURCE,
      context: { kind: 'document', documentId: feature.id }, from: document.activeElement,
    })
  useDocumentAlerts('feature-next', [card !== null && !isClosed && alertOf(card, { orgSlug, projectKey: project.key }, { ask, write: () => setWriting(true), writeDesign: inside.write, stopDesign: writing.stop, close, join: pair.open }, t, card.kind === 'pair' ? pair.problem : card.kind === 'items' ? inside.problem : writing.problem)], on && state.status === 'loading')
  return {
    fact: next && next.counts.items > 0 ? workFact(next, { orgSlug, projectKey: project.key }, t) : null,
    dialog: (
      <>
        {pair.dialog}
        {isWriting && <FirstItem client={client} org={org} project={project} documentId={feature.id} onClose={() => setWriting(false)} />}
      </>
    ),
  }
}

/** What the agent does with the design at the moment, and the way to stop it, for whoever asked for it and the project's Admins. `documentId` null: nothing is read. */
function useDesignJob(client: SpecsClient, orgId: string, project: SpecProjectDetail, documentId: string | null, onStopped: () => void): { stop: (() => Promise<void>) | null; problem: AgentProblem | null } {
  const me = useSession().session?.user.id ?? null
  const projectId = project.id
  const store = useMemo(() => (documentId === null ? NO_JOB : agentJobStoreFor(client, { orgId, projectId, documentId })), [client, documentId, orgId, projectId])
  // the store may be from an earlier job of the same design
  useEffect(() => void store.load(true), [store])
  const { job, problem } = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  return {
    stop: job && canCancel(job, me, project.allowed) ? () => store.cancel().then(onStopped) : null,
    problem,
  }
}
const NOTHING = { job: null, problem: null } satisfies Pick<AgentJobState, 'job' | 'problem'>
const NO_JOB: Pick<AgentJobStore, 'load' | 'subscribe' | 'cancel'> & { snapshot(): Pick<AgentJobState, 'job' | 'problem'> } = { load: async () => {}, subscribe: () => () => {}, cancel: async () => {}, snapshot: () => NOTHING }

interface Presses {
  ask(): Promise<unknown>
  write(): void
  writeDesign(): Promise<unknown>
  /** Null: somebody else asked for it. */
  stopDesign: (() => Promise<unknown>) | null
  close(): void
  /** Shows what would go where. */
  join(): Promise<void>
}

/** The words of a card and its buttons. */
export function alertOf(card: NextCard, { orgSlug, projectKey }: { orgSlug: string; projectKey: string }, { ask, write, writeDesign, stopDesign, close, join }: Presses, t: T, problem: SpecsProblem | null = null): DocumentAlert {
  const notNow = { label: t('specs.frame.alert.notNow'), onPress: close }
  const about = { id: 'feature-next', weight: WEIGHT, kind: 'info' as const, ...(problem && !problem.silent ? { problem: t(problem.key, problem.values) } : {}) }
  switch (card.kind) {
    case 'pair': {
      const open = { label: t('specs.onePage.next.pair.open'), href: specPath(orgSlug, projectKey, card.pair.slug, 'requirements'), data: { 'data-next-pair': card.pair.slug } }
      return {
        ...about,
        title: t('specs.onePage.next.pair.title'),
        text: t('specs.onePage.next.pair.text', { title: card.pair.title }),
        main: card.joins ? { label: t('specs.onePage.next.pair.join'), onPress: join, data: { 'data-next-pair-join': '' } } : open,
        quiet: card.joins ? open : notNow,
      }
    }
    case 'items':
      return {
        ...about,
        title: t('specs.onePage.next.items.title'),
        text: t(card.asks ? (card.hasDesign ? 'specs.onePage.next.items.withDesign' : 'specs.onePage.next.items.text') : 'specs.onePage.next.items.byHand'),
        main: card.asks
          ? { label: t('specs.onePage.next.items.make'), onPress: ask, data: { 'data-next-work-items': '' } }
          : { label: t('specs.onePage.next.items.write'), onPress: write, data: { 'data-next-work-items': 'by-hand' } },
        quiet: card.designFirst ? { label: t('specs.onePage.next.items.designFirst'), onPress: writeDesign, data: { 'data-next-design': '' } } : notNow,
      }
    case 'build':
      return {
        ...about,
        title: t('specs.onePage.next.build.title'),
        text: t('specs.onePage.next.build.text', { key: card.item.key, title: card.item.title }),
        main: { label: t('specs.onePage.next.build.open', { key: card.item.key }), href: workItemPath(orgSlug, projectKey, card.item.key), data: { 'data-next-build': card.item.key } },
        quiet: notNow,
      }
    case 'design': {
      const href = designDocPath(orgSlug, projectKey, card.design.name)
      if (card.state === 'suggested') {
        return {
          ...about,
          title: t('specs.onePage.next.design.waits'),
          text: t('specs.onePage.next.design.suggested', { count: card.suggestions, formatted: formatNumber(card.suggestions) }),
          main: { label: t('specs.onePage.next.design.read'), href, data: { 'data-next-design-read': '' } },
          quiet: notNow,
        }
      }
      return {
        ...about,
        title: t('specs.onePage.next.design.running'),
        text: t(card.beforeItems ? 'specs.onePage.next.design.beforeItems' : 'specs.onePage.next.design.meanwhile'),
        main: { label: t('specs.onePage.next.design.open'), href, data: { 'data-next-design-open': '' } },
        ...(stopDesign ? { quiet: { label: t('specs.onePage.next.design.stop'), says: t('specs.onePage.next.design.stopSays'), onPress: stopDesign, data: { 'data-next-design-stop': '' } } } : {}),
      }
    }
  }
}

/** "3 work items, 1 done", and which. */
export function workFact(next: FeatureNext, { orgSlug, projectKey }: { orgSlug: string; projectKey: string }, t: T): Fact {
  const { items, done } = next.counts
  return {
    id: 'work',
    words: t('specs.onePage.work.words', { count: items, formatted: formatNumber(items), done: formatNumber(done) }),
    label: t('specs.onePage.work.label'),
    details: (
      <FactList more={items > FACTS_LISTED && <span className="text-foreground/70">{t('specs.onePage.work.more', { count: items - FACTS_LISTED, formatted: formatNumber(items - FACTS_LISTED) })}</span>}>
        {next.items.slice(0, FACTS_LISTED).map((item) => (
          <li key={item.id} data-feature-item={item.key}>
            <ShellLink href={workItemPath(orgSlug, projectKey, item.key)} className={LINK}><span className="font-mono">{item.key}</span> <span dir="auto">{item.title}</span></ShellLink>{' '}
            <span className="text-foreground/70">{statusLabel(t, item)}</span>
          </li>
        ))}
      </FactList>
    ),
  }
}

/** The first work item, written by hand where no agent makes them. It has the page in its context. */
function FirstItem({ client, org, project, documentId, onClose }: { client: SpecsClient; org: CurrentOrg; project: SpecProjectDetail; documentId: string; onClose(): void }) {
  const { assignees } = useProjectPeople(client, org.orgId, project)
  return <NewWorkItemDialog org={org} project={project} client={client} features={[]} assignees={assignees} first={{ specId: '', documentId }} onClose={onClose} />
}
