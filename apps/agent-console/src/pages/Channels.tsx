/** `areas/<area>/channels`: where people talk with the agents of the area outside the Console, and who is who there (docs/agents/channels.md). */
import { askedOf, searchFor } from '../channels/asked.ts'
import { ChannelList } from '../channels/pages/ChannelList.tsx'
import { OwnLinks } from '../channels/pages/OwnLinks.tsx'
import { WhoIsWho } from '../channels/pages/WhoIsWho.tsx'
import { areaPath } from '../state/address.ts'
import { useConsole, usePlace, useTexts } from '../state/console.tsx'
import { Page } from '../ui/Page.tsx'
import { maySee, type ConsolePageProps } from './index.ts'

export function Channels({ area }: ConsolePageProps) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  return (
    <Page title={t('channels.title')}>
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('channels.what')}</p>
      <div className="grid max-w-6xl items-start gap-8 xl:grid-cols-2">
        {maySee({ needs: 'channels.list' }, area.roles) && <ChannelList key={`all-${area.id}`} area={area} />}
        {maySee({ needs: 'channel_links.list' }, area.roles) && <WhoIsWho key={`who-${area.id}`} area={area} asked={askedOf(address.query())} go={(asked) => address.go(areaPath(area.id, 'channels') + searchFor(asked))} />}
        <OwnLinks key={`own-${area.id}`} area={area.id} />
      </div>
    </Page>
  )
}
