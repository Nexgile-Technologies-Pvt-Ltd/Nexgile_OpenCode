/**
 * Browser fixture of ../titles-and-announcer.test.tsx (WEB-12): the shell with three still pages in place of pages
 * that call the platform: Agents and New workspace (each with its heading, focused as WEB-01's pages do, and a
 * button; their titles come from the route) and a settings page that sets its own title, as OrgSettingsPage does.
 */
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import { usePageHeadingFocus } from '../../page-heading'
import { ShellApp } from '../../ShellApp'
import { SHELL_ROUTES, type ShellRouteDefinition } from '../../routes'
import { useShellTitle } from '../../titles'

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

function SettingsStub() {
  useShellTitle('web.titles.settings', { page: 'Members' })
  return <StillPage heading="Members" />
}

const routes: ShellRouteDefinition[] = SHELL_ROUTES.map(route => {
  if (route.name === 'agents') return { ...route, page: () => <StillPage heading="Agents" /> }
  if (route.name === 'agentsNew') return { ...route, page: () => <StillPage heading="New workspace" />, flag: undefined }
  if (route.name === 'orgSettings') return { ...route, page: SettingsStub }
  return route
})

createRoot(document.getElementById('root')!).render(<ShellApp routes={routes} />)
