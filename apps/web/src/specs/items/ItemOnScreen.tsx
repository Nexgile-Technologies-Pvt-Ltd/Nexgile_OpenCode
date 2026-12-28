/**
 * What `ItemScreen` (WRK-2) needs beside the item itself, read and saved here: its Context, the sections under the talk, which come with
 * their numbers, and where a ticket can be made of it.
 */
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { MentionedIn } from '../design-docs/MentionedIn'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { ItemRequests } from '../requests/ItemRequests'
import { ItemAttachments } from './ItemAttachments'
import { useItemContext } from './ItemContext'
import { ItemScreen, type ItemScreenProps } from './ItemScreen'
import { ItemSharedChats } from './ItemSharedChats'
import { TicketForm, useTicketTargets } from './MakeTicket'
import { itemRights } from './model'

export interface ItemOnScreenProps extends Omit<ItemScreenProps, 'orgSlug' | 'project' | 'contextLinks' | 'onAttach' | 'ticketForm' | 'folds'> {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  /** SGN-7: the person sees a part of the project, without its chats, its tickets and what it asks of others. */
  part: boolean
  /** Changes when something of the project did: what is read here is read again. */
  contextTick: number
  /** Something here changed the item: it is read again. */
  onRead(): void
}

export function ItemOnScreen({ org, project, client, part, contextTick, onRead, ...view }: ItemOnScreenProps) {
  const { i18n } = useTranslation()
  const { item, now } = view
  const input = useRef<HTMLInputElement>(null)
  const canWrite = itemRights(project.allowed).edit
  const context = useItemContext({ orgId: org.orgId, projectId: project.id, itemKey: item.key, canWrite, feedback: !part, client, reload: contextTick, onChanged: onRead })
  const targets = useTicketTargets({ orgId: org.orgId, itemKey: item.key, client, on: canWrite && !part && item.ticket === null && item.status !== 'canceled' })
  const at = { orgId: org.orgId, orgSlug: org.slug, projectId: project.id, projectKey: project.key, client }
  return (
    <ItemScreen
      {...view}
      orgSlug={org.slug}
      project={project}
      contextLinks={context}
      onAttach={() => input.current?.click()}
      ticketForm={targets.length > 0 ? <TicketForm key={item.key} orgId={org.orgId} itemKey={item.key} client={client} targets={targets} onMade={onRead} /> : null}
      folds={
        <>
          <ItemAttachments orgId={org.orgId} projectId={project.id} itemId={item.id} itemKey={item.key} canWrite={canWrite} client={client} fold inputRef={input} />
          {!part && <ItemSharedChats client={client} orgId={org.orgId} orgSlug={org.slug} projectKey={project.key} itemKey={item.key} now={now} locale={i18n.language || 'en'} reload={contextTick} fold />}
          {!part && <ItemRequests org={org} project={project} item={item} client={client} onSent={onRead} fold />}
          <MentionedIn {...at} kind="work_item" itemRef={item.key} fold />
        </>
      }
    />
  )
}
