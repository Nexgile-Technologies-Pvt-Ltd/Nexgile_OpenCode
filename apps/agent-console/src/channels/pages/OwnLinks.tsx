/** Where the person who looks is linked, and how they come to a link where they are not. */
import { useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { useLostRemoval } from '../../state/lost.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { momentIn } from '../../ui/time.ts'
import { Said } from '../../ui/Voice.tsx'
import { UndoLink } from './UndoLink.tsx'

type OwnLink = Answer<'my_channel_links.list'>['links'][number]

export function OwnLinks({ area }: { area: string }) {
  const { t, language } = useTexts()
  const known = useAnswer('my_channel_links.list', { params: { area } })
  const { data, at, refresh } = known
  const heading = useRef<HTMLHeadingElement>(null)
  const [undone, setUndone] = useState<{ channel: string } | null>(null)
  const isThere = ({ id }: OwnLink): boolean => data?.links.some((one) => one.id === id) !== false
  const [onUndone, onLost] = useLostRemoval('', at, isThere, ({ channelTitle }) => {
    setUndone({ channel: channelTitle })
    heading.current?.focus()
  })
  return (
    <section aria-labelledby="own" className="min-w-0">
      <h2 ref={heading} tabIndex={-1} id="own" className="mb-1 text-label-lg font-semibold">
        {t('channels.own')}
      </h2>
      <p className="mb-3 text-label text-secondary">{t('channels.own.what')}</p>
      <Said when={undone} className="mb-3 empty:hidden">
        {undone && <Notice kind="good">{t('channels.undo.done.own', { channel: undone.channel })}</Notice>}
      </Said>
      <KnownPart known={known} isSecond>
        {data?.channels.length === 0 && <Notice>{t('channels.none')}</Notice>}
        <ul className="divide-y divide-subtle rounded-lg border bg-paper empty:hidden">
          {data?.channels.map(({ channel, title }) => {
            const links = data.links.filter((one) => one.channel === channel)
            return (
              <li key={channel} className="space-y-2 px-4 py-3">
                <h3 className="font-medium break-words">{title}</h3>
                {links.length === 0 && <p className="text-label text-secondary">{t('channels.own.none')}</p>}
                {links.map((link) => (
                  <div key={link.id} className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <p className="min-w-0 text-label break-words">
                      {t('channels.own.as', { name: visible(link.name), at: momentIn(language, Date.parse(link.linkedAt!), data.timeZone) })}
                    </p>
                    <UndoLink isOwn area={area} link={link} at={at} refresh={refresh} onUndone={onUndone} onLost={onLost} />
                  </div>
                ))}
              </li>
            )
          })}
        </ul>
      </KnownPart>
    </section>
  )
}
