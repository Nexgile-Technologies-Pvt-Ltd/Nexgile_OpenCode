/** Of whom an administrator has said that they have left: no group gives them a role here any more. Administrators say here that somebody is back. */
import { useEffect, useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { useLostRemoval } from '../../state/lost.ts'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { momentIn } from '../../ui/time.ts'
import { Said } from '../../ui/Voice.tsx'
import { SayOf } from './SayOf.tsx'

type Leaver = Answer<'people.leavers'>['people'][number]

const BACK = { label: 'access.leavers.back', of: 'access.leavers.back.of', more: 'access.leavers.back.more', sure: 'access.leavers.back.sure', unsure: 'access.leavers.back.unsure' } as const

export interface LeaversProps {
  area: string
  mayChange: boolean
  /** It counts what was done in the list of people: then somebody can be new here, or gone. */
  changes: number
}

export function Leavers({ area, mayChange, changes }: LeaversProps) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const [before, setBefore] = useState<number | null>(null)
  const { data, at, refresh } = useAnswer('people.leavers', { params: { area }, query: before === null ? {} : { before } })
  useEffect(() => {
    if (changes > 0) void refresh()
  }, [changes])
  const [done, setDone] = useState<string | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const isThere = ({ id }: Leaver): boolean => data?.people.some((one) => one.id === id) !== false
  const [onBack, onLost] = useLostRemoval(String(before), at, isThere, ({ name }: Leaver) => {
    setDone(t('access.leavers.back.done', { name: visible(name) }))
    // its button is not there any more
    heading.current?.focus()
  })
  // In most areas there is nobody to name. A list that was here stays when the last one goes, with the heading that gets the focus then
  const wasThere = useRef(false)
  wasThere.current ||= (data?.people.length ?? 0) > 0
  if (!data || !wasThere.current) return null
  const moment = (time: string): string => momentIn(language, Date.parse(time))
  return (
    <section aria-labelledby="leavers" className="mb-8 max-w-3xl">
      <h2 ref={heading} tabIndex={-1} id="leavers" className="mb-2 text-label-lg font-semibold">
        {t('access.leavers')}
      </h2>
      <p className="mb-3 text-label text-secondary">{t('access.leavers.about')}</p>
      <Said when={done} className="mb-3 empty:hidden">
        {done && <Notice kind="good">{done}</Notice>}
      </Said>
      {data.people.length === 0 && <p className="text-label">{t('access.leavers.nobody')}</p>}
      <ul className="divide-y divide-subtle rounded-lg border bg-paper empty:hidden">
        {data.people.map((person) => (
          <li key={person.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-4 py-3">
            <div className="min-w-0 text-label wrap-anywhere">
              <p className="font-medium">{visible(person.name)}</p>
              {person.email && <p className="text-secondary">{visible(person.email)}</p>}
              <p className="text-secondary">{person.saidBy?.name ? t('access.leavers.at', { at: moment(person.leftAt), who: visible(person.saidBy.name) }) : t('access.leavers.at.unknown', { at: moment(person.leftAt) })}</p>
              {person.seenSince && <p>{t('access.leavers.seen', { at: moment(person.seenSince) })}</p>}
            </div>
            {mayChange && <SayOf person={person} texts={BACK} at={at} send={({ id }) => client('people.is_back', { params: { area, person: id } })} refresh={refresh} onDone={onBack} onLost={onLost} />}
          </li>
        ))}
      </ul>
      <ListPages
        label={t('access.leavers')}
        back={before === null ? null : { text: t('inbox.list.first'), go: () => setBefore(null) }}
        on={data.next === null ? null : { text: t('agents.list.more'), go: () => setBefore(data.next) }}
      />
    </section>
  )
}
