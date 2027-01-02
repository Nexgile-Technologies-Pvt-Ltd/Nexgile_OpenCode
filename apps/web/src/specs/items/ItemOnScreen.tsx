/**
 * What `ItemScreen` (WRK-2) needs beside the item itself, read and saved here: its Context, the tests at its lines (WRK-3), the sections
 * under the talk, which come with their numbers, and where a ticket can be made of it.
 */
import { useCallback, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { MentionedIn } from '../design-docs/MentionedIn'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { ItemRequests } from '../requests/ItemRequests'
import { draftFlagsOn, draftTestCasesWithAgent } from '../tests/draft-with-agent'
import { ItemAttachments } from './ItemAttachments'
import { useItemContext } from './ItemContext'
import type { LinesTests } from './ItemLines'
import { ItemScreen, type ItemScreenProps } from './ItemScreen'
import { ItemSharedChats } from './ItemSharedChats'
import { draftRequest } from './line-tests'
import { TicketForm, useTicketTargets } from './MakeTicket'
import { itemRights } from './model'
import { useLineTests } from './use-line-tests'

/** Test cases that a search for one shows. */
const FOUND = 20

export interface ItemOnScreenProps extends Omit<ItemScreenProps, 'orgSlug' | 'project' | 'contextLinks' | 'lineTests' | 'onAttach' | 'ticketForm' | 'folds'> {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  /** SGN-7: the person sees a part of the project, without its chats, its tickets and what it asks of others. */
  part: boolean
  /** Changes when something of the project did: what is read here is read again. */
  contextTick: number
  /** Changes when something else is known of how its runs were tried out (`triedKey`). */
  tried: string
  /** Something here changed the item: it is read again. */
  onRead(): void
}

export function ItemOnScreen({ org, project, client, part, contextTick, tried, onRead, ...view }: ItemOnScreenProps) {
  const { t, i18n } = useTranslation()
  const { item, now } = view
  const input = useRef<HTMLInputElement>(null)
  const canWrite = itemRights(project.allowed).edit
  const context = useItemContext({ orgId: org.orgId, projectId: project.id, itemKey: item.key, canWrite, feedback: !part, client, reload: contextTick, onChanged: onRead })
  const targets = useTicketTargets({ orgId: org.orgId, itemKey: item.key, client, on: canWrite && !part && !item.ticket && item.status !== 'canceled' })
  const testsOn = useFlag('specs.tests', org.orgId)
  const lines = useLineTests({ orgId: org.orgId, projectId: project.id, item, isOn: testsOn, reload: `${contextTick} ${tried}`, client, onStale: onRead })
  const find = useCallback<LinesTests['find']>(
    async (words, signal) => {
      const { items, nextCursor } = await client.call('specs.testCases.list', { params: { orgId: org.orgId, projectId: project.id }, query: { limit: FOUND, groupBy: 'none', ...(words ? { q: words } : {}) } }, { signal })
      return { items, isMore: nextCursor !== null }
    },
    [client, org.orgId, project.id],
  )
  const lineTests: LinesTests = {
    state: lines,
    find,
    // SGN-10: what the agent drafts is for members
    onDraft: draftFlagsOn(org.orgId) && !project.guest ? (rest, from) => void draftTestCasesWithAgent({ orgId: org.orgId, projectId: project.id, request: draftRequest(item, rest, t), from }) : null,
  }
  const at = { orgId: org.orgId, orgSlug: org.slug, projectId: project.id, projectKey: project.key, client }
  return (
    <ItemScreen
      {...view}
      orgSlug={org.slug}
      project={project}
      contextLinks={context}
      lineTests={lineTests}
      onAttach={() => input.current?.click()}
      ticketForm={targets.length > 0 ? <TicketForm key={item.key} orgId={org.orgId} itemKey={item.key} client={client} targets={targets} onMade={onRead} /> : null}
      folds={
        <>
          <ItemAttachments orgId={org.orgId} projectId={project.id} itemId={item.id} itemKey={item.key} canWrite={canWrite} client={client} fold inputRef={input} />
          {!part && <ItemSharedChats client={client} orgId={org.orgId} orgSlug={org.slug} projectKey={project.key} itemKey={item.key} now={now} locale={i18n.language || 'en'} reload={contextTick} />}
          {!part && <ItemRequests org={org} project={project} item={item} />}
          <MentionedIn {...at} kind="work_item" itemRef={item.key} fold />
        </>
      }
    />
  )
}
