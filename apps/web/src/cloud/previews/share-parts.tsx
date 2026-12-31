/** Parts of a card that opens something of a workspace to others: an app that runs (SHW-2) and a published creation (SHW-3). */
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { SettingsSwitch } from '../../settings/components/SettingsSwitch'
import { PersonToList, type PeopleLoad } from '../../specs/components/PersonPicker'
import { loadOrgPeople } from '../../specs/org-people'
import type { SharePlace } from './ShareCard'

export function Switch({ id, label, hint, isOn, isBusy, name, onChange }: { id: string; label: string; hint: string; isOn: boolean; isBusy: boolean; name: string; onChange(isOn: boolean): void }) {
  return (
    <div className="flex min-h-8 min-w-0 items-start gap-2 py-1 max-sm:min-h-11 pointer-coarse:min-h-11">
      <SettingsSwitch id={id} checked={isOn} disabled={isBusy} aria-describedby={`${id}-hint`} onChange={(event) => onChange(event.target.checked)} data-share-switch={name} />
      <span className="flex min-w-0 flex-col">
        <label htmlFor={id} className="cursor-pointer wrap-anywhere">{label}</label>
        <span id={`${id}-hint`} className="wrap-anywhere text-caption text-secondary">{hint}</span>
      </span>
    </div>
  )
}

/** Who is named, and somebody more. `isPending`: they count once the first one is there. */
export function NamedPeople({ place, people, isBusy, isPending = false, onAdd, onRemove }: { place: Pick<SharePlace, 'client' | 'orgId' | 'userId'>; people: ReadonlyArray<{ userId: string; displayName: string | null }>; isBusy: boolean; isPending?: boolean; onAdd(person: { userId: string; displayName: string | null }): void; onRemove(userId: string): void }) {
  const { t } = useTranslation()
  const [load, setLoad] = useState<PeopleLoad>({ status: 'loading' })
  useEffect(() => {
    let isOver = false
    loadOrgPeople(place.client, place.orgId).then((value) => { if (!isOver) setLoad({ status: 'ready', value }) }, (error: unknown) => { if (!isOver) setLoad({ status: 'error', error }) })
    return () => { isOver = true }
  }, [place.client, place.orgId])
  const exclude = useMemo(() => new Set([...people.map(({ userId }) => userId), ...(place.userId ? [place.userId] : [])]), [people, place.userId])
  return (
    <div className="flex min-w-0 flex-col gap-2" data-share-people="">
      {people.length > 0 && (
        <ul className="flex min-w-0 flex-wrap gap-1.5">
          {people.map((person) => {
            const name = person.displayName ?? t('specs.members.unnamed')
            return (
              <li key={person.userId} className="flex min-w-0 max-w-full items-center gap-1 rounded-full bg-fill-hover py-0.5 pe-0.5 ps-2.5" data-share-person={person.userId}>
                <span className="min-w-0 truncate" title={name}>{name}</span>
                <button type="button" disabled={isBusy} aria-label={t('cloud.share.remove', { name })} onClick={() => onRemove(person.userId)} className="flex size-6 shrink-0 items-center justify-center rounded-full hover:bg-fill-pressed focus-visible:outline-2 focus-visible:outline-focus disabled:opacity-50 max-sm:size-9 pointer-coarse:size-9">
                  <X aria-hidden="true" className="size-3.5" />
                </button>
              </li>
            )
          })}
        </ul>
      )}
      <PersonToList people={load} exclude={exclude} busy={isBusy} label={t('cloud.share.addPerson')} onAdd={onAdd} />
      {isPending && <p className="wrap-anywhere text-secondary">{t('cloud.share.pendingPeople')}</p>}
    </div>
  )
}
