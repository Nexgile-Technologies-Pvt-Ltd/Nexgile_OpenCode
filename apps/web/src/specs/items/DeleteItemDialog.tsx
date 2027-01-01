/** Asks before a work item goes for good. What somebody wrote in it or put to it meanwhile is told first (`../components/last-look.tsx`). */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkItemDetail } from '@nexgile/platform-client'
import { DeleteForGood } from '../components/DeleteForGood'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { insideWorkItem } from '../inside'
import { workItemProblem } from './errors'

/** The most comments that one question answers: whoever talks more than that is not counted to the last one. */
const COUNTED = 100

export interface DeleteItemDialogProps {
  item: WorkItemDetail
  /** How many the page shows; left out while it does not know yet. */
  comments: number | undefined
  params: { orgId: string; key: string }
  client: SpecsClient
  onDeleted(): void
  onClose(): void
}

export function DeleteItemDialog({ item, comments, params, client, onDeleted, onClose }: DeleteItemDialogProps) {
  const { t } = useTranslation()
  // somebody who may not read the files of the item is asked without them
  const filesNow = () => client.call('specs.attachments.listForItem', { params }).then(({ items }) => items.length, () => undefined)
  // no list on the page is told of a new file, so they are counted when the dialog opens
  const [row] = useState(() => {
    const opened: Parameters<typeof insideWorkItem>[0] = { item, comments: comments === undefined ? undefined : Math.min(comments, COUNTED) }
    void filesNow().then((files) => {
      opened.files = files
    })
    return opened
  })
  return (
    <DeleteForGood
      name="delete-item"
      row={row}
      read={async () => {
        const [now, said, files] = await Promise.all([client.call('specs.workItems.get', { params }), client.call('specs.workItems.comments', { params, query: { limit: COUNTED } }), filesNow()])
        return { item: now, comments: said.items.length, files }
      }}
      inside={insideWorkItem}
      title={t('specs.workItems.deleteItem.title', { key: item.key })}
      description={() => t('specs.workItems.deleteItem.body')}
      confirmLabel={t('specs.workItems.page.deleteItem')}
      busyLabel={t('specs.workItems.deleteItem.busy')}
      describe={workItemProblem}
      remove={() => client.call('specs.workItems.delete', { params })}
      onDeleted={onDeleted}
      onClose={onClose}
    />
  )
}
