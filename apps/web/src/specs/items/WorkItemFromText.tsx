/**
 * The work item that somebody makes of selected text (PGE-2): the form of a new item, with the text and the spec filled in. The
 * person stays where they read: the item that was made opens beside the text (`ItemSheet`), and the address keeps it.
 */
import { useEffect, useRef } from 'react'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { openSheet, useSheet } from '../components/sheet-address'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useProjectPeople } from '../project-people'
import { askForWorkItem, itemFromText, useTextForItem } from './from-text'
import { useItemMemories } from './item-memory'
import { itemSheet } from './ItemLink'
import { ItemSheet } from './ItemSheet'
import { NewWorkItemDialog, type ItemFeature } from './NewWorkItem'
import { useItemLookups } from './use-item-lookups'

interface Place {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
}

/** `documentId`: the document on the screen, whose text it is. */
export function WorkItemFromText({ spec, documentId, ...place }: Place & { spec: ItemFeature; documentId: string | null }) {
  const asked = useTextForItem()
  const open = useSheet()
  const isItemOpen = open?.kind === 'item'
  // Closed again it stays: what was begun in the item may still be refused, and it says so
  const wasItemOpen = useRef(false)
  wasItemOpen.current ||= isItemOpen
  useEffect(() => () => askForWorkItem(null), [documentId])
  return (
    <>
      {asked && asked.documentId === documentId && <FormOfText {...place} spec={spec} text={asked.text} />}
      {wasItemOpen.current && <ItemOfAddress {...place} itemKey={isItemOpen ? open.id : null} />}
    </>
  )
}

function FormOfText({ org, project, client, spec, text }: Place & { spec: ItemFeature; text: string }) {
  const { assignees } = useProjectPeople(client, org.orgId, project)
  return (
    <NewWorkItemDialog
      org={org}
      project={project}
      client={client}
      features={[spec]}
      assignees={assignees}
      start={{ ...itemFromText(text), specId: spec.id }}
      onMade={(item) => openSheet(itemSheet(item.key))}
      onClose={() => askForWorkItem(null)}
    />
  )
}

function ItemOfAddress({ org, project, client, itemKey }: Place & { itemKey: string | null }) {
  const memories = useItemMemories()
  const { lookups, reload } = useItemLookups(client, org.orgId, project)
  return <ItemSheet itemKey={itemKey} memories={memories} org={org} project={project} client={client} lookups={lookups} row={null} before={null} after={null} onProjectChanged={reload} />
}
