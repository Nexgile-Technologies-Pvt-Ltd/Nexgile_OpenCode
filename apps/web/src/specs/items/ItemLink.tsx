/**
 * A link to a work item, by where it stands (`ItemLinksContext`): in a list it opens the item beside that list; in an item beside a
 * list it opens the other one there, and Back leads back; everywhere else it leads to the item's page.
 */
import { createContext, useContext, type AnchorHTMLAttributes, type ReactNode } from 'react'
import { ShellLink } from '../components/parts'
import { SheetLink } from '../components/SideSheet'
import type { SheetRef } from '../components/sheet-address'
import { workItemPath } from '../paths'

export const itemSheet = (key: string): SheetRef => ({ kind: 'item', id: key })

export const ItemLinksContext = createContext<'page' | 'list' | 'sheet'>('page')

export function ItemLink({ orgSlug, projectKey, itemKey, ...rest }: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { orgSlug: string; projectKey: string; itemKey: string; children: ReactNode } & { [data: `data-${string}`]: string | undefined }) {
  const stands = useContext(ItemLinksContext)
  const page = { ...rest, href: workItemPath(orgSlug, projectKey, itemKey) }
  return stands === 'page' ? <ShellLink {...page} /> : <SheetLink {...page} sheet={itemSheet(itemKey)} isInside={stands === 'sheet'} />
}
