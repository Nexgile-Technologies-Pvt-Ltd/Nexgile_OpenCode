/**
 * The search in the window's header (EAS-5): on every page of Specs at the same place, with **Search everything** in it. On a page of a project
 * it looks in this project first, and offers the others when nothing is there. A window without the room has a button that leads to the page of
 * the search. That page has its own field, so nothing stands here then.
 */
import { createPortal } from 'react-dom'
import { Search } from 'lucide-react'
import { isMac } from '@/lib/platform'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { navigateShell } from '../../shell/router'
import { ShellLink } from '../components/parts'
import { useMedia } from '../hooks/use-media'
import { searchPath } from '../paths'
import { headerPlace, useSearchInHeader } from './header-search'
import './header-search.css'
import { searchShortcutLabel } from './model'
import { SearchBox } from './SearchBox'
import { useSearchName } from './search-name'
import { useSearchShortcut } from './search-shortcut'

/** The room that the field needs beside the names of the products, the bell, Help and the organisation. */
const WITH_FIELD = '(min-width: 78rem)'

export function HeaderSearch({ projectKey }: { projectKey: string | null }) {
  const isHere = useSearchInHeader(useCurrentOrg().orgId)
  const hasField = useMedia(WITH_FIELD)
  const place = headerPlace()
  if (!isHere || !place) return null
  return createPortal(hasField ? <HeaderField projectKey={projectKey} /> : <HeaderButton projectKey={projectKey} />, place)
}

function HeaderField({ projectKey }: { projectKey: string | null }) {
  const name = useSearchName(useCurrentOrg().orgId)
  return (
    <div role="search" aria-label={name} className="header-search" data-header-search="field" data-specs-search-bar="">
      <SearchBox shortcutBadge inHeader {...(projectKey === null ? {} : { only: projectKey })} />
    </div>
  )
}

function HeaderButton({ projectKey }: { projectKey: string | null }) {
  const org = useCurrentOrg()
  const name = useSearchName(org.orgId)
  const path = searchPath(org.slug, projectKey === null ? '' : `project:${projectKey} `)
  useSearchShortcut(() => navigateShell(path), true)
  return (
    <ShellLink
      href={path}
      aria-label={name}
      aria-keyshortcuts={isMac ? 'Meta+Shift+F' : 'Control+Shift+F'}
      title={`${name} (${searchShortcutLabel(isMac)})`}
      className="grid size-9.5 place-items-center rounded-lg text-muted-foreground pointer-coarse:h-11 hover:bg-foreground/5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      data-header-search="button"
    >
      <Search aria-hidden="true" className="size-4.5" />
    </ShellLink>
  )
}
