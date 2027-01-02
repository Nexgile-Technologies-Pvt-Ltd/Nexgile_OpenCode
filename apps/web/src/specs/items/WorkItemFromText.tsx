/**
 * The work item that somebody makes of selected text (PGE-2): the form of a new item, with the text and the spec filled in. The
 * person stays where they read: the item that was made opens beside the text (`ItemSheet`), and the address keeps it.
 */
import { useEffect, useLayoutEffect, useRef } from 'react'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { openSheet, useSheet } from '../components/sheet-address'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useProjectPeople } from '../project-people'
import { askForWorkItem, itemFromText, toText, useTextForItem, type TextForItem } from './from-text'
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

/** `documentId`: the document on the screen, whose text it is. `spec` null: it is the page of a feature, which the item is about (DPH-7). */
export function WorkItemFromText({ spec, documentId, ...place }: Place & { spec: ItemFeature | null; documentId: string | null }) {
  const asked = useTextForItem()
  const open = useSheet()
  const isItemOpen = open?.kind === 'item'
  // Closed again it stays: what was begun in the item may still be refused, and it says so
  const wasItemOpen = useRef(false)
  wasItemOpen.current ||= isItemOpen
  useEffect(() => () => askForWorkItem(null), [documentId])
  return (
    <>
      {asked && asked.documentId === documentId && <FormOfText {...place} spec={spec} asked={asked} />}
      {wasItemOpen.current && <ItemOfAddress {...place} itemKey={isItemOpen ? open.id : null} />}
    </>
  )
}

function FormOfText({ org, project, client, spec, asked }: Place & { spec: ItemFeature | null; asked: TextForItem }) {
  const { assignees } = useProjectPeople(client, org.orgId, project)
  // the dialog gives the focus back to the element, unless the item that was made has it by then
  useLayoutEffect(() => () => queueMicrotask(() => {
    if (document.activeElement?.matches('[data-spec-editor-content]')) toText(asked)
  }), [asked])
  return (
    <NewWorkItemDialog
      org={org}
      project={project}
      client={client}
      features={spec ? [spec] : []}
      assignees={assignees}
      first={{ ...itemFromText(asked.text), ...(spec ? { specId: spec.id } : { specId: '', documentId: asked.documentId }) }}
      onCreated={(item) => openSheet(itemSheet(item.key), { from: asked.editor?.isDestroyed === false ? asked.editor.view.dom : null })}
      onClose={() => askForWorkItem(null)}
    />
  )
}

function ItemOfAddress({ org, project, client, itemKey }: Place & { itemKey: string | null }) {
  const memories = useItemMemories(org)
  const { lookups, reload } = useItemLookups(client, org.orgId, project)
  return <ItemSheet itemKey={itemKey} memories={memories} org={org} project={project} client={client} lookups={lookups} row={null} before={null} after={null} onProjectChanged={reload} />
}
