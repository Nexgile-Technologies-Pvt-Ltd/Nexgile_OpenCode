/** Who the people of the chat programs are here. Whoever is not linked gets no answers there. */
import { useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { maySee, type AreaOfMe } from '../../pages/index.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { useLostRemoval } from '../../state/lost.ts'
import { nothingOn } from '../../ui/empty-page.ts'
import { FIELD } from '../../ui/field.ts'
import { ListField, ListForm, useIsLong } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { momentIn } from '../../ui/time.ts'
import { Said } from '../../ui/Voice.tsx'
import { EVERYBODY, linksQuery, STATES, type AskedLinks } from '../asked.ts'
import { UndoLink } from './UndoLink.tsx'

type Link = Answer<'channel_links.list'>['links'][number]

/** Beside each other where there is room for it, and below each other on a phone. */
const COLUMNS = 'sm:grid-cols-[minmax(0,6fr)_minmax(0,6fr)_minmax(0,5fr)] gap-x-4'

export function WhoIsWho({ area, asked, go }: { area: AreaOfMe; asked: AskedLinks; go(to: AskedLinks): void }) {
  const { t } = useTexts()
  const channels = useAnswer('channels.list', { params: { area: area.id } }).data?.channels ?? []
  const known = useAnswer('channel_links.list', { params: { area: area.id }, query: linksQuery(asked) })
  const { data, at, refresh } = known
  const isAsked = asked.who + asked.state + asked.channel + asked.after !== ''
  const isLong = useIsLong(isAsked || (data?.next ?? null) !== null)
  const heading = useRef<HTMLHeadingElement>(null)
  const [undone, setUndone] = useState<{ name: string; channel: string } | null>(null)
  const mayUndo = maySee({ needs: 'channel_links.undo' }, area.roles)
  const nobody = nothingOn(t, asked.after, t(isAsked ? 'channels.who.nobody' : 'channels.who.none'))
  const isLinked = ({ id }: Link): boolean => data?.links.some((one) => one.id === id && one.person !== null) !== false
  const [onUndone, onLost] = useLostRemoval(JSON.stringify(asked), at, isLinked, ({ name, channelTitle }) => {
    setUndone({ name, channel: channelTitle })
    // its button is not there any more
    heading.current?.focus()
  })
  return (
    <section aria-labelledby="who" className="min-w-0">
      <h2 ref={heading} tabIndex={-1} id="who" className="mb-1 text-label-lg font-semibold">
        {t('channels.who')}
      </h2>
      <p className="mb-3 text-label text-secondary">{t('channels.who.what')}</p>
      <Said when={undone} className="mb-3 empty:hidden">
        {undone && <Notice kind="good">{t('channels.undo.done', { name: visible(undone.name), channel: undone.channel })}</Notice>}
      </Said>
      {isLong && (
        <ListForm
          values={{ who: asked.who, state: asked.state, channel: asked.channel }}
          from={asked.after}
          found={data ? { count: data.links.length, hasMore: data.next !== null, nothing: nobody } : null}
          send={t('runs.list.find')}
          onSend={({ who = '', state = '', channel = '' }) => go({ ...EVERYBODY, who, state, channel })}
        >
          <ListField label={t('access.people.search')} className="min-w-0 flex-1 basis-48">
            <input name="who" type="search" maxLength={200} autoComplete="off" className={FIELD} />
          </ListField>
          <ListField label={t('agents.list.which')} className="basis-40">
            <select name="state" className={FIELD}>
              <option value="">{t('access.keys.all')}</option>
              {STATES.map((state) => (
                <option key={state} value={state}>
                  {t(`channels.who.${state}`)}
                </option>
              ))}
            </select>
          </ListField>
          {(channels.length > 1 || asked.channel !== '') && (
            <ListField label={t('channels.column.channel')} className="basis-40">
              <select name="channel" className={FIELD}>
                <option value="">{t('access.keys.all')}</option>
                {[...channels, ...(asked.channel === '' || channels.some(({ channel }) => channel === asked.channel) ? [] : [{ channel: asked.channel, title: asked.channel }])].map(({ channel, title }) => (
                  <option key={channel} value={channel}>
                    {title}
                  </option>
                ))}
              </select>
            </ListField>
          )}
        </ListForm>
      )}
      <KnownPart known={known} isSecond>
        {data?.links.length === 0 ? (
          <Notice>{nobody}</Notice>
        ) : (
          <div className="rounded-lg border bg-paper">
            <div aria-hidden className={`hidden border-b border-subtle px-4 py-2 text-label text-secondary sm:grid ${COLUMNS}`}>
              <span>{t('channels.who.there')}</span>
              <span>{t('channels.who.here')}</span>
            </div>
            <ul className="divide-y divide-subtle">
              {data?.links.map((link) => (
                <OneLink key={link.id} area={area.id} timeZone={data.timeZone} link={link} mayUndo={mayUndo} at={at} refresh={refresh} onUndone={onUndone} onLost={onLost} />
              ))}
            </ul>
          </div>
        )}
        <ListPages
          label={t('access.people.pages')}
          back={asked.after ? { text: t('inbox.list.first'), go: () => go({ ...asked, after: '' }) } : null}
          on={data?.next ? { text: t('agents.list.more'), go: () => go({ ...asked, after: data.next! }) } : null}
        />
      </KnownPart>
    </section>
  )
}

interface OneLinkProps {
  area: string
  timeZone: string
  link: Link
  mayUndo: boolean
  at: number | null
  refresh(): Promise<void>
  onUndone(link: Link): void
  onLost(link: Link): void
}

function OneLink({ area, timeZone, link, mayUndo, ...more }: OneLinkProps) {
  const { t, language } = useTexts()
  const { name, channelTitle, person, linkedAt } = link
  return (
    <li className="px-4 py-3">
      <div className={`grid gap-y-1 ${COLUMNS}`}>
        <p className="min-w-0 break-words">
          <span className="font-medium">
            <bdi>{visible(name)}</bdi>
          </span>{' '}
          <span className="text-label text-secondary">({channelTitle})</span>
        </p>
        <div className="min-w-0">
          <p className="break-words">{person ? <bdi>{visible(person.name)}</bdi> : <span className="text-secondary">{t('channels.who.nobodyYet')}</span>}</p>
          {person?.email && <p className="text-label wrap-anywhere text-secondary">{person.email}</p>}
        </div>
        <p className={`self-start justify-self-start rounded-full px-2.5 py-0.5 text-label font-medium ${person ? 'bg-success-tint' : 'bg-info-tint'}`}>{t(person ? 'channels.who.linked' : 'channels.who.not_linked')}</p>
      </div>
      {person && linkedAt !== null && (
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="min-w-0 text-label break-words text-secondary">{t('channels.who.since', { person: visible(person.name), at: momentIn(language, Date.parse(linkedAt), timeZone) })}</p>
          {mayUndo && <UndoLink area={area} link={link} {...more} />}
        </div>
      )}
    </li>
  )
}
