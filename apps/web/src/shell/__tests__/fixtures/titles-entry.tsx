/**
 * Browser fixture of ../titles-and-announcer.test.tsx (WEB-12): the shell with three still pages in place of pages
 * that call the platform: All workspaces and New workspace (each with its heading, focused as WEB-01's pages do, and a
 * button; their titles come from the route), a settings page that sets its own title, as OrgSettingsPage does, and a
 * workspace: its name in the title, or, at `?creation=`, a title that the page writes to the tab itself. The settings page also says
 * in a part of it how long ago it was opened.
 */
import { useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import { formatRelative } from '../../../format'
import { usePageHeadingFocus } from '../../page-heading'
import { ShellApp } from '../../ShellApp'
import { SHELL_ROUTES, type ShellRouteDefinition } from '../../routes'
import { useShellTitle, useWholeTitle } from '../../titles'

setupI18n([initReactI18next])

function StillPage({ heading }: { heading: string }) {
  const ref = usePageHeadingFocus()
  return (
    <>
      <h1 ref={ref} tabIndex={-1}>{heading}</h1>
      <button type="button">Continue</button>
    </>
  )
}

const OPENED = Date.now()
const OpenedAgo = () => <p data-opened-ago="">{formatRelative(OPENED)}</p>

function SettingsStub() {
  useShellTitle('web.titles.settings', { page: 'Members' })
  return <><StillPage heading="Members" /><OpenedAgo /></>
}

function WorkspaceStub() {
  const creation = location.search.startsWith('?creation=')
  useWholeTitle(creation ? null : 'Registry core · Acme Dev')
  useEffect(() => {
    if (creation) document.title = 'A picture'
  }, [creation])
  return <StillPage heading="Registry core" />
}

const routes: ShellRouteDefinition[] = SHELL_ROUTES.map(route => {
  if (route.name === 'agents') return { ...route, page: () => <StillPage heading="All workspaces" /> }
  if (route.name === 'agentsNew') return { ...route, page: () => <StillPage heading="New workspace" />, flag: undefined }
  if (route.name === 'workspace') return { ...route, page: WorkspaceStub }
  if (route.name === 'orgSettings') return { ...route, page: SettingsStub }
  return route
})

createRoot(document.getElementById('root')!).render(<ShellApp routes={routes} />)
