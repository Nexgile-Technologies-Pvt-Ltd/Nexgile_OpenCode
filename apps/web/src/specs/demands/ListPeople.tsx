/**
 * Who may open a list of demands (SCP-2): everybody who reads the project, or named people alone. The files a limited list
 * is read from are kept to the same people. Its people change this, and so does who manages the project, without seeing
 * what is in it.
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DEMAND_LIMITS, type DemandList, type DemandLists } from '@nexgile/platform-client'
import { Lock } from 'lucide-react'
import { formatList } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import { BothChanged } from '../components/SavedMeanwhile'
import { useLiveForm } from '../edit-version'
import { PersonToList, type PeopleLoad } from '../components/PersonPicker'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useOneAction } from '../hooks/useOneAction'
import { loadOrgPeople } from '../org-people'
import { demandsProblem, LIST_KIND_KEYS } from './model'
import type { DemandsClient } from './parts'

export type LimitedList = DemandLists['limited'][number]
export interface ListPerson {
  userId: string
  name: string | null
}

/** The people of a list in one line; who left the organisation has no name here. */
export function PeopleNames({ people }: { people: readonly ListPerson[] }) {
  const { t, i18n } = useTranslation()
  return <span dir="auto">{formatList(people.map((p) => p.name ?? t('specs.demands.owner.former')), { locale: i18n.language || 'en' })}</span>
}

export function LimitedBadge() {
  const { t } = useTranslation()
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded border border-border px-1.5 py-0.5 text-label-sm" data-list-limited="">
      <Lock aria-hidden="true" className="size-3" />
      {t('specs.demands.people.badge')}
    </span>
  )
}

/** The organisation's people, read once somebody is to be named. The server refuses who has no role in the project. */
function useOrgPeople(client: DemandsClient, orgId: string, isWanted: boolean): PeopleLoad {
  const [people, setPeople] = useState<PeopleLoad>({ status: 'loading' })
  useEffect(() => {
    if (!isWanted) return
    let live = true
    loadOrgPeople(client, orgId).then(
      (value) => live && setPeople({ status: 'ready', value }),
      (error: unknown) => live && setPeople({ status: 'error', error }),
    )
    return () => {
      live = false
    }
  }, [client, orgId, isWanted])
  return people
}

export interface PeopleFieldProps {
  client: DemandsClient
  orgId: string
  /** Null: everybody who reads the project. */
  value: readonly ListPerson[] | null
  /** Somebody who is on the list whatever is chosen: who makes it. */
  fixed: ListPerson | null
  busy: boolean
  fault: string | null
  onChange(next: ListPerson[] | null): void
}

export function PeopleField({ client, orgId, value, fixed, busy, fault, onChange }: PeopleFieldProps) {
  const { t } = useTranslation()
  const id = useId()
  const members = useOrgPeople(client, orgId, value !== null)
  const all = [...(fixed ? [fixed] : []), ...(value ?? []).filter((p) => p.userId !== fixed?.userId)]
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={fault ? `${id}-fault` : undefined} data-list-people={value === null ? 'everybody' : all.length}>
      <legend className="mb-1.5 text-label-sm font-medium">{t('specs.demands.people.label')}</legend>
      <label className="flex items-start gap-2 text-label-sm">
        <input type="radio" name={`${id}-who`} className="mt-0.5 shrink-0" checked={value === null} disabled={busy} onChange={() => onChange(null)} data-list-people-choice="everybody" />
        <span className="min-w-0">{t('specs.demands.people.everybody')}</span>
      </label>
      <label className="flex items-start gap-2 text-label-sm">
        <input type="radio" name={`${id}-who`} className="mt-0.5 shrink-0" checked={value !== null} disabled={busy} onChange={() => onChange([])} data-list-people-choice="named" />
        <span className="min-w-0">{t('specs.demands.people.named')}</span>
      </label>
      {value !== null && (
        <div className="flex min-w-0 flex-col gap-3 ps-6">
          <p className="text-label-sm text-foreground/70">{t('specs.demands.people.files')}</p>
          {all.length > 0 && (
            <ul className="flex min-w-0 flex-col gap-1" aria-label={t('specs.demands.people.chosen')}>
              {all.map((p) => {
                const name = p.name ?? t('specs.demands.owner.former')
                return (
                  <li key={p.userId} className="flex min-w-0 items-center justify-between gap-2 rounded-md border border-border px-2 py-1 text-label-sm" data-list-person={p.userId}>
                    <span className="min-w-0 wrap-anywhere" dir="auto">{name}</span>
                    {p.userId === fixed?.userId ? (
                      <span className="shrink-0 text-foreground/70">{t('specs.demands.people.you')}</span>
                    ) : (
                      <SecondaryButton className="h-7 shrink-0 px-2 text-label-sm" disabled={busy} onClick={() => onChange((value ?? []).filter((x) => x.userId !== p.userId))} aria-label={t('specs.demands.files.removeOf', { name })} data-list-person-remove="">{t('specs.demands.files.remove')}</SecondaryButton>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          {all.length < DEMAND_LIMITS.peoplePerList ? (
            <PersonToList
              people={members}
              exclude={new Set(all.map((p) => p.userId))}
              busy={busy}
              label={t('specs.demands.people.add')}
              onAdd={(person) => onChange([...(value ?? []), { userId: person.userId, name: person.displayName ?? person.email ?? null }])}
            />
          ) : (
            <p className="text-label-sm text-foreground/70">{t('specs.demands.people.full', { max: DEMAND_LIMITS.peoplePerList })}</p>
          )}
        </div>
      )}
      {fault && <p id={`${id}-fault`} role="alert" className="text-label-sm text-destructive">{fault}</p>}
    </fieldset>
  )
}

/** A list that somebody else changed first is read again, so that the open form has it (`useLiveForm`). */
export const toldOf = (onStale: () => void) => (error: unknown): never => {
  if (demandsProblem(error).stale) onStale()
  throw error
}

export interface ListPeopleDialogProps {
  client: DemandsClient
  orgId: string
  projectId: string
  list: Pick<DemandList, 'id' | 'name' | 'revision'> & { people: readonly ListPerson[] | null }
  /** The signed-in person, when they can open the list now. */
  me: ListPerson | null
  /** Somebody else changed the list first: it is read again. */
  onStale(): void
  onClose(): void
  /** `list` is null when the person cannot open it any more. */
  onSaved(list: DemandList | null): void
}

export function ListPeopleDialog({ client, orgId, projectId, list, me, onStale, onClose, onSaved }: ListPeopleDialogProps) {
  const { t } = useTranslation()
  const { busy, problem, run } = useOneAction(demandsProblem)
  const { values, set, theirs, isChanged } = useLiveForm(list, ({ people: named }): { people: readonly ListPerson[] | null } => ({ people: named }))
  const { people } = values
  const [tried, setTried] = useState(false)
  // who limits an open list may forget themself: they are on it first, and may still take themself off
  const choose = (next: ListPerson[] | null) => {
    set({ people: next !== null && people === null && me !== null ? [me] : next })
  }
  const isEmpty = people !== null && people.length === 0
  const leaves = me !== null && people !== null && !isEmpty && !people.some((p) => p.userId === me.userId)
  const opens = people === null && list.people !== null
  return (
    <SettingsDialog
      name="demand-list-people"
      title={t('specs.demands.people.title', { name: list.name })}
      busy={busy}
      wide
      scrollBody
      onClose={onClose}
      onSubmit={() => {
        setTried(true)
        if (isEmpty) return
        void run(async () => {
          const body = { people: people === null ? null : people.map((p) => p.userId), revision: list.revision }
          onSaved((await client.call('specs.demandLists.setPeople', { params: { orgId, projectId, listId: list.id }, body }).catch(toldOf(onStale))).list)
        })
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-list-people-save="">{t(busy ? 'specs.demands.saving' : 'specs.demands.save')}</PrimaryButton>
        </>
      }
    >
      <PeopleField client={client} orgId={orgId} value={people} fixed={null} busy={busy} fault={tried && isEmpty ? t('specs.demands.people.missing') : null} onChange={choose} />
      <div role="status" className="text-label-sm font-medium empty:hidden">
        {leaves && <p data-list-people-leaves="">{t('specs.demands.people.leaves')}</p>}
        {opens && <p data-list-people-opens="">{t('specs.demands.people.opens')}</p>}
      </div>
      {theirs.people !== undefined
        ? <BothChanged fields={[[t('specs.demands.people.label'), theirs.people === null ? t('specs.demands.people.everybody') : theirs.people.map((p) => p.name ?? t('specs.demands.owner.former')).join('\n')]]} />
        : isChanged && <Notice tone="info">{t('web.settings.changedMeanwhile')}</Notice>}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** Lists the person manages and may not open: only that they are there, and for whom. */
export function LimitedLists({ lists, mayEdit, onPeople }: { lists: readonly LimitedList[]; mayEdit: boolean; onPeople(list: LimitedList): void }) {
  const { t } = useTranslation()
  const id = useId()
  if (lists.length === 0) return null
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-labelledby={id} data-limited-lists={lists.length}>
      <h3 id={id} className="text-label font-semibold">{t('specs.demands.people.others')}</h3>
      <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.demands.people.othersHint')}</p>
      <ul className={`${SPECS_PANEL} divide-y divide-border`}>
        {lists.map((list) => (
          <li key={list.id} className="flex min-w-0 flex-wrap items-center gap-2 px-4 py-3 text-label-sm sm:px-5" data-limited-list={list.id}>
            <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
              <p className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="min-w-0 font-semibold wrap-anywhere" dir="auto">{list.name}</span>
                <span className="shrink-0 rounded border border-border px-1.5 py-0.5">{t(LIST_KIND_KEYS[list.kind])}</span>
                <LimitedBadge />
              </p>
              <p className="min-w-0 wrap-anywhere text-foreground/70">{list.people.length > 0 ? <PeopleNames people={list.people} /> : t('specs.demands.people.nobody')}</p>
            </div>
            {mayEdit && <SecondaryButton onClick={() => onPeople(list)} aria-label={`${t('specs.demands.people.button')}: ${list.name}`} data-limited-list-people="">{t('specs.demands.people.button')}</SecondaryButton>}
          </li>
        ))}
      </ul>
    </section>
  )
}
