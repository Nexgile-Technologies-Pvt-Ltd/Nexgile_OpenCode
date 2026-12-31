/**
 * WLK-6: a field that takes the key of another item ("Waits for", "Part of") offers the items of the project while it is open and while
 * somebody writes: a person knows what the item is about, not its number. A browser finds them by the key and by the title. A key can
 * be typed as before, also when the list could not be read.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { WORK_ITEM_STATUSES, type WorkItemListItem } from '@nexgile/platform-client'
import type { SpecsClient } from '../hooks/useSpecsProject'

export type ItemKeyChoice = Pick<WorkItemListItem, 'key'> & { title?: string | undefined }

/** So many are offered at once. */
export const KEY_CHOICES = 20
/** How long a pause in the writing is, before the list is asked for again. */
const PAUSE_MS = 250
const MAX_WORDS = 200
const NOT_CANCELED = WORK_ITEM_STATUSES.filter((status) => status !== 'canceled')

/** The items whose title or key has these words, the last changed first; those of the project without words, and for the beginning of a key. Canceled ones are left out: nothing waits for them. */
export async function findItemKeys(client: Pick<SpecsClient, 'call'>, scope: { orgId: string; projectId: string; projectKey: string }, words: string): Promise<ItemKeyChoice[]> {
  const written = words.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, MAX_WORDS).trim()
  const q = `${scope.projectKey}-`.startsWith(written.toUpperCase()) ? '' : written
  const { items } = await client.call('specs.workItems.list', { params: { orgId: scope.orgId, projectId: scope.projectId }, query: { ...(q ? { q } : {}), status: NOT_CANCELED, sort: ['-updated_at'], fields: ['title'], limit: KEY_CHOICES } })
  return items
}

export function KeyOptions({ id, items, except }: { id: string; items: readonly ItemKeyChoice[]; except: readonly string[] }) {
  return <datalist id={id} data-item-key-choices="">{items.filter((one) => !except.includes(one.key)).map((one) => <option key={one.key} value={one.key} label={one.title ? `${one.key} ${one.title}` : one.key} />)}</datalist>
}

/** Around the field, whose `list` is `id`. */
export function ItemKeyChoices({ id, except, find, children }: { id: string; /** The item itself, and what it waits for already. */ except: readonly string[]; find(words: string): Promise<readonly ItemKeyChoice[]>; children: ReactNode }) {
  const [words, setWords] = useState('')
  const [items, setItems] = useState<readonly ItemKeyChoice[]>([])
  useEffect(() => {
    let isGone = false
    const timer = setTimeout(() => {
      find(words).then((found) => { if (!isGone) setItems(found) }, () => {})
    }, words ? PAUSE_MS : 0)
    return () => {
      isGone = true
      clearTimeout(timer)
    }
  }, [find, words])
  return (
    <div className="contents" onInput={(event) => setWords((event.target as HTMLInputElement).value)}>
      {children}
      <KeyOptions id={id} items={items} except={except} />
    </div>
  )
}
