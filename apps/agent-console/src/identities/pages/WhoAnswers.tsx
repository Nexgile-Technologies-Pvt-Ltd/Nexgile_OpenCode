/**
 * Who answers for each agent and workflow of an area, and which systems it may use. Without that, nothing leaves for it
 * (docs/agents/identities.md), so whoever still needs it stands first. Administrators change it here, and an auditor reads it.
 */
import { useRef, useState } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { useAnswer, useConsole, useNow, useTexts } from '../../state/console.tsx'
import { useLostRemoval } from '../../state/lost.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { MayCome } from '../../ui/Page.tsx'
import { Said } from '../../ui/Voice.tsx'
import { nameOf } from '../address.ts'
import { entriesOf, mayGiveAccess, type Entry } from '../draft.ts'
import { OneEntry } from './OneEntry.tsx'

/** `me`: the person who looks at the page. */
export function WhoAnswers({ area, me }: { area: AreaOfMe; me: string }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const now = useNow()
  const known = useAnswer('identities.list', { params: { area: area.id } })
  const { data, at, refresh } = known
  const heading = useRef<HTMLHeadingElement>(null)
  // the page of an agent leads here with its name, and then its form is open already
  const [asked] = useState(() => address.query().get('for'))
  const [taken, setTaken] = useState<{ name: string } | null>(null)
  const mayChange = mayGiveAccess(area.roles)
  const entries = data ? entriesOf(data) : []
  const oneOf = (entry: Entry): { id: string; name: string } => ({ id: nameOf(entry), name: entry.title ?? entry.id })
  const isThere = ({ id }: { id: string }): boolean => !data || entries.some((one) => nameOf(one) === id && one.identity !== null)
  const [onTaken, onLost] = useLostRemoval<{ id: string; name: string }>(area.id, at, isThere, ({ name }) => {
    setTaken({ name })
    // its button is not there any more
    heading.current?.focus()
  })
  if (!data) return <MayCome known={known} />
  return (
    <section aria-labelledby="who-answers" className="mb-8 max-w-3xl">
      <h2 ref={heading} tabIndex={-1} id="who-answers" className="mb-2 text-label-lg font-semibold">
        {t('identities.title')}
      </h2>
      <p className="mb-3 text-label text-secondary">{t('identities.more')}</p>
      <Said when={taken} className="mb-3 empty:hidden">
        {taken && <Notice kind="good">{t('identities.takenAway', { name: visible(taken.name) })}</Notice>}
      </Said>
      {entries.length === 0 ? (
        <Notice>{t('identities.none')}</Notice>
      ) : (
        <ul className="divide-y divide-subtle rounded-lg border bg-paper">
          {entries.map((entry) => (
            <OneEntry key={nameOf(entry)} area={area.id} entry={entry} now={now} mayChange={mayChange} isAsked={asked === nameOf(entry)} me={me} at={at} refresh={refresh} onTaken={() => onTaken(oneOf(entry))} onLost={() => onLost(oneOf(entry))} />
          ))}
        </ul>
      )}
    </section>
  )
}
