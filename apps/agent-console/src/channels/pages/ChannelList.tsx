/** The chat programs in which agents of the area answer: how each is, who answers there, and a test message to the one who looks. */
import type { ReactNode } from 'react'
import type { Answer } from '../../api/client.ts'
import { SettingsOff } from '../../new-parts/SettingsOff.tsx'
import type { AreaOfMe } from '../../pages/index.ts'
import type { Tone } from '../../runs/sentence.ts'
import { Dot } from '../../runs/pages/StateMark.tsx'
import { maySee } from '../../pages/index.ts'
import { useAnswer, useNow, useTexts } from '../../state/console.tsx'
import { LinkButton } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { agoIn, momentIn } from '../../ui/time.ts'
import { TestMessage } from './TestMessage.tsx'

type Channel = Answer<'channels.list'>['channels'][number]

const TONES: Record<Channel['state'], Tone> = { not_agreed: 'waiting', no_secret: 'waiting', not_tried: 'plain', works: 'good', login: 'bad', away: 'waiting' }
/** Beside each other where there is room for it, and below each other on a phone. */
const COLUMNS = 'lg:grid lg:grid-cols-[minmax(0,6fr)_minmax(0,4fr)_minmax(0,3fr)_minmax(0,4fr)_minmax(0,4fr)_10rem] lg:gap-x-4'
const DAY_MS = 86_400_000
/** Where the first letter is the one of another chat program. */
const LETTERS: Readonly<Record<string, string>> = { telegram: 'G' }

export interface ChannelListProps {
  area: AreaOfMe
  /** The page with the settings of this channel open. */
  pathTo(channel: string): string
}

export function ChannelList({ area, pathTo }: ChannelListProps) {
  const { t } = useTexts()
  const known = useAnswer('channels.list', { params: { area: area.id } })
  const { data } = known
  const mayChange = maySee({ needs: 'channels.save' }, area.roles)
  return (
    <section aria-labelledby="channels" className="min-w-0 xl:col-span-2">
      <h2 id="channels" className="sr-only">
        {t('channels.all')}
      </h2>
      <KnownPart known={known}>
        {data?.channels.length === 0 ? (
          <Notice title={t('channels.none')}>{!mayChange || area.features?.includes('settings') ? t(data.others.length > 0 && mayChange ? 'channels.none.add' : 'channels.none.more') : <SettingsOff area={area} says="channels.none.off" />}</Notice>
        ) : (
          <div className="rounded-lg border bg-paper">
            <div aria-hidden className={`hidden border-b border-subtle px-4 py-2 text-label text-secondary ${COLUMNS}`}>
              {(['channel', 'state', 'linked', 'agents', 'last'] as const).map((column) => (
                <span key={column}>{t(`channels.column.${column}`)}</span>
              ))}
            </div>
            <ul className="divide-y divide-subtle">
              {data?.channels.map((channel) => (
                <OneChannel key={channel.channel} area={area} timeZone={data.timeZone} channel={channel} pathTo={pathTo} />
              ))}
            </ul>
          </div>
        )}
      </KnownPart>
    </section>
  )
}

function OneChannel({ area, timeZone, channel, pathTo }: ChannelListProps & { timeZone: string; channel: Channel }) {
  const { t, language } = useTexts()
  const now = useNow()
  const { title, state, bot, place, people, linked, agents, lastAt, refused, refusedAt } = channel
  const last = lastAt === null ? null : Date.parse(lastAt)
  const lacksSecret = (state === 'login' || state === 'no_secret') && maySee({ needs: 'channels.put_secret' }, area.roles)
  return (
    <li className={`px-4 py-3 ${COLUMNS}`}>
      <div className="flex min-w-0 gap-3">
        <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-lg bg-fill-selected text-label font-semibold text-accent">
          {LETTERS[channel.channel] ?? title.split(' ').at(-1)!.slice(0, 1).toUpperCase()}
        </span>
        <div className="min-w-0">
          <h3 className="font-semibold break-words">{title}</h3>
          {bot !== null && <p className="text-label break-words text-secondary">{place === null ? t('channels.bot', { bot: visible(bot) }) : t('channels.bot.in', { bot: visible(bot), place: visible(place) })}</p>}
        </div>
      </div>
      <dl className="mt-3 space-y-1 lg:contents">
        <Cell name={t('channels.column.state')}>
          <span className="inline-flex items-baseline gap-2">
            <Dot tone={TONES[state]} />
            {t(`channels.state.${state}`)}
          </span>
          {refused > 0 && refusedAt !== null && <span className="block text-label text-secondary">{t('channels.refused', { count: refused, at: momentIn(language, Date.parse(refusedAt), timeZone) })}</span>}
        </Cell>
        <Cell name={t('channels.column.linked')}>{t('channels.linked', { linked, people })}</Cell>
        <Cell name={t('channels.column.agents')}>{agents.length === 0 ? t('channels.agents.none') : agents.map(({ id, title: name }) => (name === null ? t('channels.agents.away', { agent: id }) : visible(name))).join(', ')}</Cell>
        <Cell name={t('channels.column.last')}>{last === null ? t('channels.last.none') : now - last < DAY_MS ? agoIn(language, now - last) : momentIn(language, last, timeZone)}</Cell>
      </dl>
      {maySee({ needs: 'channels.get' }, area.roles) ? (
        <div className="mt-3 lg:mt-0 lg:justify-self-end">
          <LinkButton to={pathTo(channel.channel)} aria-label={t(lacksSecret ? 'channels.secret.new.of' : 'channels.settings.of', { channel: title })}>
            {t(lacksSecret ? 'channels.secret.new' : 'channels.settings')}
          </LinkButton>
        </div>
      ) : (
        maySee({ needs: 'channels.test' }, area.roles) && <TestMessage area={area.id} channel={channel} />
      )}
    </li>
  )
}

/** On a phone with its name before it. Where the columns have names, the name is there for a screen reader. */
function Cell({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-wrap gap-x-2 lg:block">
      <dt className="text-secondary lg:sr-only">
        {name}
        <span className="lg:hidden">:</span>
      </dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  )
}
