/** The chat programs in which agents of the area answer: how each is, who answers there, and a test message to the one who looks. */
import { useState, type ReactNode } from 'react'
import { ApiError, type Answer } from '../../api/client.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import type { Tone } from '../../runs/sentence.ts'
import { Dot } from '../../runs/pages/StateMark.tsx'
import { maySee } from '../../pages/index.ts'
import { useAnswer, useConsole, useNow, useTexts } from '../../state/console.tsx'
import { Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { agoIn, momentIn } from '../../ui/time.ts'
import { Said } from '../../ui/Voice.tsx'

type Channel = Answer<'channels.list'>['channels'][number]

const TONES: Record<Channel['state'], Tone> = { no_secret: 'waiting', not_tried: 'plain', works: 'good', login: 'bad', away: 'waiting' }
/** Beside each other where there is room for it, and below each other on a phone. */
const COLUMNS = 'lg:grid lg:grid-cols-[minmax(0,6fr)_minmax(0,4fr)_minmax(0,3fr)_minmax(0,4fr)_minmax(0,4fr)_minmax(0,3fr)] lg:gap-x-4'
const DAY_MS = 86_400_000

export function ChannelList({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  const known = useAnswer('channels.list', { params: { area: area.id } })
  const { data } = known
  const mayTest = maySee({ needs: 'channels.test' }, area.roles)
  return (
    <section aria-labelledby="channels" className="min-w-0 xl:col-span-2">
      <h2 id="channels" className="sr-only">
        {t('channels.all')}
      </h2>
      <KnownPart known={known}>
        {data?.channels.length === 0 ? (
          <Notice title={t('channels.none')}>{t('channels.none.more')}</Notice>
        ) : (
          <div className="rounded-lg border bg-paper">
            <div aria-hidden className={`hidden border-b border-subtle px-4 py-2 text-label text-secondary ${COLUMNS}`}>
              {(['channel', 'state', 'linked', 'agents', 'last'] as const).map((column) => (
                <span key={column}>{t(`channels.column.${column}`)}</span>
              ))}
            </div>
            <ul className="divide-y divide-subtle">
              {data?.channels.map((channel) => (
                <OneChannel key={channel.channel} area={area.id} channel={channel} mayTest={mayTest} />
              ))}
            </ul>
          </div>
        )}
      </KnownPart>
    </section>
  )
}

function OneChannel({ area, channel, mayTest }: { area: string; channel: Channel; mayTest: boolean }) {
  const { t, language } = useTexts()
  const now = useNow()
  const { title, state, bot, place, people, linked, agents, lastAt, refused, refusedAt } = channel
  const last = lastAt === null ? null : Date.parse(lastAt)
  return (
    <li className={`px-4 py-3 ${COLUMNS}`}>
      <div className="flex min-w-0 gap-3">
        <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-lg bg-fill-selected text-label font-semibold text-accent">
          {title.split(' ').at(-1)!.slice(0, 1).toUpperCase()}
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
          {refused > 0 && refusedAt !== null && <span className="block text-label text-secondary">{t('channels.refused', { count: refused, at: momentIn(language, Date.parse(refusedAt)) })}</span>}
        </Cell>
        <Cell name={t('channels.column.linked')}>{t('channels.linked', { linked, people })}</Cell>
        <Cell name={t('channels.column.agents')}>{agents.length === 0 ? t('channels.agents.none') : agents.map(({ id, title: name }) => (name === null ? t('channels.agents.away', { agent: id }) : visible(name))).join(', ')}</Cell>
        <Cell name={t('channels.column.last')}>{last === null ? t('channels.last.none') : now - last < DAY_MS ? agoIn(language, now - last) : momentIn(language, last)}</Cell>
      </dl>
      {mayTest && <TestMessage area={area} channel={channel} />}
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

/** To the one who presses it, in their own chat with the bot. Two of them do no harm, so nobody has to find out whether the first one was sent. */
function TestMessage({ area, channel: { channel, title } }: { area: string; channel: Channel }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const [state, setState] = useState<'idle' | 'sends' | { outcome: Answer<'channels.test'>['outcome'] } | Lost | ApiError>('idle')
  const send = async (): Promise<void> => {
    setState('sends')
    try {
      setState(await client('channels.test', { params: { area, channel }, body: { language } }))
    } catch (error) {
      setState(error instanceof ApiError ? error : new Lost())
    }
  }
  const isKnown = typeof state === 'object' && 'outcome' in state
  return (
    <>
      <div className="mt-3 lg:mt-0 lg:justify-self-end">
        <Button aria-label={t('channels.test.of', { channel: title })} disabled={state === 'sends'} onClick={() => void send()}>
          {t('channels.test')}
        </Button>
      </div>
      <Said when={isKnown ? state : null} className="mt-3 empty:hidden lg:col-span-full">
        {isKnown && <Notice kind={state.outcome === 'sent' ? 'good' : 'info'}>{t(`channels.test.${state.outcome}`, { channel: title })}</Notice>}
      </Said>
      <div role="alert" className="mt-3 empty:hidden lg:col-span-full">
        {state instanceof Lost && <Notice kind="bad">{t('channels.test.unsure')}</Notice>}
      </div>
      {state instanceof ApiError && <div className="mt-3 lg:col-span-full"><ErrorNotice error={state} /></div>}
    </>
  )
}
