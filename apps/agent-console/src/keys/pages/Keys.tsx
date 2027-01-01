/** The access keys of programs in one area. Administrators make them here and take them back. */
import { useRef, useState } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { useAnswer, useNow, useTexts } from '../../state/console.tsx'
import { useLostRemoval } from '../../state/lost.ts'
import { EVERY_KEY, keysQuery, type AskedKeys } from '../../people/asked.ts'
import { nothingOn } from '../../ui/empty-page.ts'
import { FIELD } from '../../ui/field.ts'
import { ListField, ListForm, useIsLong } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Said } from '../../ui/Voice.tsx'
import { mayMakeKeys } from '../draft.ts'
import { MakeKey } from './MakeKey.tsx'
import { OneKey, type AccessKey } from './OneKey.tsx'

export function Keys({ area, asked, go }: { area: AreaOfMe; asked: AskedKeys; go(to: AskedKeys): void }) {
  const { t } = useTexts()
  const now = useNow()
  const known = useAnswer('access_keys.list', { params: { area: area.id }, query: keysQuery(asked) })
  const { data, refresh } = known
  const isAsked = asked.key + asked.only + asked.before !== ''
  const isLong = useIsLong(isAsked || data?.more === true)
  const heading = useRef<HTMLHeadingElement>(null)
  const [taken, setTaken] = useState<{ name: string } | null>(null)
  const isAdministrator = mayMakeKeys(area.roles)
  const isWorking = ({ id }: AccessKey): boolean => {
    const key = data?.keys.find((one) => one.id === id)
    // a list of all keys has those that were taken back too, and one that is not there stands on another page
    return key ? key.revokedAt === null : asked.only !== 'working'
  }
  const nothing = nothingOn(t, asked.before, t(isAsked ? 'access.keys.nothing' : 'access.noKeys'))
  const [onTaken, onLost] = useLostRemoval(JSON.stringify(asked), known.at, isWorking, ({ name }) => {
    setTaken({ name })
    // its button is not there any more
    heading.current?.focus()
  })
  return (
    <section aria-labelledby="keys" className="max-w-3xl">
      <h2 ref={heading} tabIndex={-1} id="keys" className="mb-2 text-label-lg font-semibold">
        {t('access.keys')}
      </h2>
      <Said when={taken} className="mb-3 empty:hidden">
        {taken && <Notice kind="good">{t('keys.takenBack', { name: visible(taken.name) })}</Notice>}
      </Said>
      {/* a new key is the first of all, and nobody shall look for it among others */}
      {isAdministrator && <MakeKey area={area} list={known} onOpen={() => isAsked && go(EVERY_KEY)} />}
      {isLong && (
        <ListForm
          of="keys"
          values={{ key: asked.key, only: asked.only }}
          from={asked.before}
          found={data ? { count: data.keys.length, hasMore: data.next !== null, nothing } : null}
          send={t('runs.list.find')}
          onSend={({ key = '', only = '' }) => go({ ...EVERY_KEY, key, only })}
        >
          <ListField label={t('access.keys.search')} className="min-w-0 flex-1 basis-64">
            <input name="key" type="search" maxLength={200} autoComplete="off" className={FIELD} />
          </ListField>
          <ListField label={t('agents.list.which')} className="basis-48">
            <select name="only" className={FIELD}>
              <option value="">{t('access.keys.all')}</option>
              <option value="working">{t('access.keys.working')}</option>
            </select>
          </ListField>
        </ListForm>
      )}
      <KnownPart known={known} isSecond>
        {data?.keys.length === 0 ? (
          <Notice>{nothing}</Notice>
        ) : (
          <ul className="divide-y divide-subtle rounded-lg border bg-paper">
            {data?.keys.map((key) => (
              <OneKey key={key.id} area={area.id} access={key} now={now} mayTakeBack={isAdministrator} at={known.at} refresh={refresh} onTaken={onTaken} onLost={onLost} />
            ))}
          </ul>
        )}
        <ListPages
          label={t('access.keys.pages')}
          back={asked.before ? { text: t('agents.releases.newest'), go: () => go({ ...asked, before: '' }) } : null}
          on={data?.next ? { text: t('agents.releases.older'), go: () => go({ ...asked, before: data.next! }) } : null}
        />
      </KnownPart>
    </section>
  )
}
