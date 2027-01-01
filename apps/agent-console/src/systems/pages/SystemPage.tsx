/** `connections/ready/<system>`: what one system of the catalogue can do, and how the connections of the area to it stand. */
import { hasApp, loadApp } from '@nexgile/agent-connectors/late'
import { type ComponentType, useMemo } from 'react'
import { withLateTexts } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useTexts } from '../../state/console.tsx'
import { Page } from '../../ui/Page.tsx'
import { isTab, type Tab } from '../address.ts'
import { BackToSystems } from '../parts.tsx'

/** Its texts are as many as those of a page, and few people open it. */
const CHECK = async () => (await withLateTexts(import('../check/CheckPage.tsx'), 'connections', 'connections.check')).CheckPage

export function SystemPage({ area, app, tab }: { area: AreaOfMe; app: string; tab: string }) {
  const { t } = useTexts()
  // the description is loaded when somebody opens the page, as the code of a page is
  const page = useMemo(() => ({ path: `connections/ready/${app}`, load: async (): Promise<ComponentType<{ area: AreaOfMe; tab: Tab }>> => {
    const [description, { OneSystem }] = await Promise.all([loadApp(app), import('./OneSystem.tsx')])
    return (props) => (description ? <OneSystem app={description} {...props} /> : null)
  } }), [app])
  const check = useMemo(() => ({ path: `connections/ready/${app}/check`, load: async (): Promise<ComponentType<{ area: AreaOfMe }>> => {
    const [description, CheckPage] = await Promise.all([loadApp(app), CHECK()])
    return (props) => (description ? <CheckPage app={description} {...props} /> : null)
  } }), [app])
  if (hasApp(app) && tab === 'check') return <OpenPage page={check} area={area} />
  if (!hasApp(app) || !isTab(tab))
    return (
      <Page title={t('connections.none.here')} above={<BackToSystems area={area.id} />}>
        <p>{t('connections.none.here.more')}</p>
      </Page>
    )
  return <OpenPage page={page} area={area} tab={tab} />
}
