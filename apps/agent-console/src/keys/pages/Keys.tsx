/** The access keys of programs in one area. Administrators make them here and take them back. */
import { useRef, useState } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { useAnswer, useNow, useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { mayMakeKeys } from '../draft.ts'
import { MakeKey } from './MakeKey.tsx'
import { OneKey } from './OneKey.tsx'

export function Keys({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  const now = useNow()
  const { data, refresh } = useAnswer('access_keys.list', { params: { area: area.id } })
  const heading = useRef<HTMLHeadingElement>(null)
  const [taken, setTaken] = useState<string | null>(null)
  const isAdministrator = mayMakeKeys(area.roles)
  if (!data) return null
  const onTaken = (name: string): void => {
    setTaken(name)
    // its button is not there any more
    heading.current?.focus()
  }
  return (
    <section aria-labelledby="keys" className="max-w-3xl">
      <h2 ref={heading} tabIndex={-1} id="keys" className="mb-2 text-label-lg font-semibold">
        {t('access.keys')}
      </h2>
      <div role="status" className="mb-3 empty:hidden">
        {taken !== null && <Notice kind="good">{t('keys.takenBack', { name: visible(taken) })}</Notice>}
      </div>
      {isAdministrator && <MakeKey area={area.id} refresh={refresh} />}
      {data.keys.length === 0 ? (
        <Notice>{t('access.noKeys')}</Notice>
      ) : (
        <ul className="divide-y divide-subtle rounded-lg border bg-paper">
          {data.keys.map((key) => (
            <OneKey key={key.id} area={area.id} access={key} now={now} mayTakeBack={isAdministrator} refresh={refresh} onTaken={onTaken} />
          ))}
        </ul>
      )}
      {data.more && <p className="mt-2 text-label text-secondary">{t('access.more')}</p>}
    </section>
  )
}
