/** `areas/<area>/channels`: where people talk with the agents of the area outside the Console, how that is set up, and who is who there (docs/agents/channels.md). `?open=teams`: with the settings of one, `?open=new`: with the question which one to add. */
import { askedOf, OPEN, searchFor } from '../channels/asked.ts'
import { ChannelList } from '../channels/pages/ChannelList.tsx'
import { ChannelSettings } from '../channels/pages/ChannelSettings.tsx'
import { ChooseChannel, NEW } from '../channels/pages/ChooseChannel.tsx'
import { OwnLinks } from '../channels/pages/OwnLinks.tsx'
import { WhoIsWho } from '../channels/pages/WhoIsWho.tsx'
import { areaPath } from '../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../state/console.tsx'
import { AreaClock } from '../ui/AreaClock.tsx'
import { LinkButton } from '../ui/Link.tsx'
import { Page } from '../ui/Page.tsx'
import { type AreaOfMe, maySee, type ConsolePageProps } from './index.ts'

export function Channels({ area, me }: ConsolePageProps) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const asked = askedOf(address.query())
  const mayAdd = maySee({ needs: 'channels.save' }, area.roles)
  const open = maySee({ needs: 'channels.get' }, area.roles) ? (address.query().get(OPEN) ?? '') : ''
  const timeZone = useAnswer('my_channel_links.list', { params: { area: area.id } }).data?.timeZone
  const pathOf = (channel: string, links = asked): string => areaPath(area.id, 'channels') + searchFor(links, channel)
  return (
    <Page title={t('channels.title')} actions={mayAdd && <AddChannel key={area.id} area={area} open={open} pathTo={pathOf} />}>
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('channels.what')}</p>
      <div className="grid max-w-6xl items-start gap-8 xl:grid-cols-2">
        {maySee({ needs: 'channels.list' }, area.roles) && <ChannelList key={`all-${area.id}`} area={area} pathTo={pathOf} />}
        {open === NEW && mayAdd && <ChooseChannel key={area.id} area={area} pathTo={pathOf} />}
        {open !== '' && open !== NEW && <ChannelSettings key={`${open}-${area.id}`} area={area} me={me} channel={open} close={() => address.go(pathOf(''))} />}
        {maySee({ needs: 'channel_links.list' }, area.roles) && <WhoIsWho key={`who-${area.id}`} area={area} asked={asked} go={(links) => address.go(pathOf(open, links))} />}
        <OwnLinks key={`own-${area.id}`} area={area.id} />
      </div>
      <AreaClock timeZone={timeZone} />
    </Page>
  )
}

/** The chat programs that nobody has set up yet. Where there are several, the page asks which one. */
function AddChannel({ area, open, pathTo }: { area: AreaOfMe; open: string; pathTo(channel: string): string }) {
  const { t } = useTexts()
  const others = useAnswer('channels.list', { params: { area: area.id } }).data?.others ?? []
  const next = others.length > 1 ? NEW : others[0]?.channel
  if (next === undefined || next === open) return null
  return (
    <LinkButton look="main" to={pathTo(next)}>
      <span aria-hidden>+</span> {t('channels.add')}
    </LinkButton>
  )
}
