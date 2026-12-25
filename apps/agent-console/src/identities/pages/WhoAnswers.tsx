/**
 * Who answers for each agent and workflow of an area, and which systems it may use. Without that, nothing leaves for it
 * (docs/agents/identities.md), so whoever still needs it stands first. Administrators change it here, and an auditor reads it.
 */
import { useRef, useState } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { useAnswer, useConsole, useNow, useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { entriesOf, mayGiveAccess, nameOf } from '../draft.ts'
import { OneEntry } from './OneEntry.tsx'

export function WhoAnswers({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const now = useNow()
  const { data, refresh } = useAnswer('identities.list', { params: { area: area.id } })
  const heading = useRef<HTMLHeadingElement>(null)
  // the page of an agent leads here with its name, and then its form is open already
  const [asked] = useState(() => address.query().get('for'))
  const [taken, setTaken] = useState<string | null>(null)
  const mayChange = mayGiveAccess(area.roles)
  if (!data) return null
  const entries = entriesOf(data)
  const onTaken = (name: string): void => {
    setTaken(name)
    // its button is not there any more
    heading.current?.focus()
  }
  return (
    <section aria-labelledby="who-answers" className="mb-8 max-w-3xl">
      <h2 ref={heading} tabIndex={-1} id="who-answers" className="mb-2 text-label-lg font-semibold">
        {t('identities.title')}
      </h2>
      <p className="mb-3 text-label text-secondary">{t('identities.more')}</p>
      <div role="status" className="mb-3 empty:hidden">
        {taken !== null && <Notice kind="good">{t('identities.takenAway', { name: visible(taken) })}</Notice>}
      </div>
      {entries.length === 0 ? (
        <Notice>{t('identities.none')}</Notice>
      ) : (
        <ul className="divide-y divide-subtle rounded-lg border bg-paper">
          {entries.map((entry) => (
            <OneEntry key={nameOf(entry)} area={area.id} entry={entry} now={now} mayChange={mayChange} isAsked={asked === nameOf(entry)} refresh={refresh} onTaken={onTaken} />
          ))}
        </ul>
      )}
    </section>
  )
}
