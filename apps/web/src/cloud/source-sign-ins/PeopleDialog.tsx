/** Who is signed in to a source with their own account, for an Owner or Admin (CTL-7): a search, and **Sign out** beside one or for everybody. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PersonAtSource, PersonSource } from '@nexgile/platform-client'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ListSearch } from '../../settings/components/SettingsList'
import { usePagedList } from '../../settings/components/use-paged-list'
import { useSettled } from '../../settings/components/use-settled'
import { LongList } from './LongList'
import { tellTabs } from './message'
import type { SourcesClient } from './model'
import { SignedInAs, THUMB } from './parts'

const SEARCH_MS = 250

export function PeopleDialog({ client, orgId, source, onEnded, onClose }: { client: SourcesClient; orgId: string; source: PersonSource; onEnded(): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const params = { orgId, sourceId: source.id }
  const [typed, setTyped] = useState('')
  const words = useSettled(typed.trim(), SEARCH_MS)
  const [rows, list] = usePagedList<PersonAtSource>(
    JSON.stringify([source.id, words]),
    (cursor) => client.call('personSources.people', { params, query: { ...(words ? { q: words } : {}), ...(cursor ? { cursor } : {}) } }),
    { keyOf: ({ person }) => person.id, quiet: true },
  )
  const [ending, setEnding] = useState<PersonAtSource['person'] | 'all' | null>(null)
  const ended = () => {
    tellTabs(source.id)
    onEnded()
  }

  return (
    <SettingsDialog
      name="signed-in-people"
      wide="lg"
      scrollBody
      title={t('web.ownSignIns.people.title', { name: source.name })}
      onClose={onClose}
      onSubmit={onClose}
      actions={
        <>
          <DangerButton onClick={() => setEnding('all')} data-sign-out-everybody="">{t('web.ownSignIns.people.signOutAll')}</DangerButton>
          <PrimaryButton type="submit">{t('web.ownSignIns.people.close')}</PrimaryButton>
        </>
      }
    >
      <div className="@container flex min-w-0 flex-col gap-3">
        <h3 id={`${id}-list`} className="sr-only">{t('web.ownSignIns.people.title', { name: source.name })}</h3>
        <ListSearch label={t('web.ownSignIns.people.search')} value={typed} onChange={setTyped} />
        <LongList
          name="signed-in-people"
          rows={rows}
          labelledBy={`${id}-list`}
          keyOf={({ person }) => person.id}
          onLoad={() => void list.load()}
          onMore={() => void list.loadMore()}
          none={<p role="status" className="text-label-sm text-secondary">{t(words ? 'web.settings.table.noMatch' : 'web.ownSignIns.people.none')}</p>}
        >
          {({ person, signIn }) => (
            <div className="grid min-w-0 grid-cols-1 items-center gap-x-4 gap-y-1.5 @lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_6rem]" data-signed-in-person={person.id}>
              <div className="min-w-0 wrap-anywhere">
                <p className="font-medium" dir="auto">{person.name || person.email}</p>
                {person.name && <p className="text-secondary">{person.email}</p>}
              </div>
              <p className="min-w-0"><span className="sr-only">{t('web.ownSignIns.signedInAs')} </span><SignedInAs mine={signIn} /></p>
              <SecondaryButton className={`justify-self-start !px-3 !py-1 !text-label-sm @lg:justify-self-end ${THUMB}`} onClick={() => setEnding(person)} aria-label={t('web.ownSignIns.people.signOutOf', { name: person.name || person.email })}>{t('web.systemSignIn.signOut')}</SecondaryButton>
            </div>
          )}
        </LongList>
      </div>
      {ending && (
        <ConfirmDialog
          name="end-sign-ins"
          danger
          title={ending === 'all' ? t('web.ownSignIns.people.endAllTitle', { name: source.name }) : t('web.ownSignIns.people.endOneTitle', { person: ending.name || ending.email, name: source.name })}
          description={<p>{t(ending === 'all' ? 'web.ownSignIns.people.endAllText' : 'web.ownSignIns.people.endOneText')}</p>}
          confirmLabel={t(ending === 'all' ? 'web.ownSignIns.people.signOutAll' : 'web.systemSignIn.signOut')}
          busyLabel={t('web.ownSignIns.people.ending')}
          onClose={() => setEnding(null)}
          onConfirm={async () => {
            if (ending === 'all') await client.call('personSources.endAll', { params })
            else await client.call('personSources.endOne', { params: { ...params, userId: ending.id } })
            ended()
            setEnding(null)
            if (ending === 'all') onClose()
            else await list.refresh()
          }}
        />
      )}
    </SettingsDialog>
  )
}
