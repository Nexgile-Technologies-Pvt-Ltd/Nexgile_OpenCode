/** Who is responsible for an entry, or for all drafts of a file (ONT-6): a role, or one person who may approve. */
import { useEffect, useId, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Notice } from '../../pages/page-parts'
import type { StudioClient } from '../home-store'
import { isText, isTyped } from '../unsent'
import { FIELD, LABEL } from './parts'

interface Approver { email: string; name: string | null }
/** The people who could be the owner: the owners and admins of the organisation. Null while they are read; the error when they cannot be. */
function useApprovers(client: StudioClient, orgId: string): Approver[] | null | 'failed' {
  const [people, setPeople] = useState<Approver[] | null | 'failed'>(null)
  useEffect(() => {
    let isHere = true
    const read = async (role: 'owner' | 'admin') => (await client.call('orgs.members.list', { params: { orgId }, query: { role, limit: 100 } })).items
    Promise.all([read('owner'), read('admin')]).then(
      (lists) => { if (isHere) setPeople(lists.flat().flatMap(({ email, displayName, accountDeleted }) => (email && !accountDeleted ? [{ email, name: displayName }] : []))) },
      () => { if (isHere) setPeople('failed') },
    )
    return () => { isHere = false }
  }, [client, orgId])
  return people
}

export interface ChosenOwner { to: 'role' | 'person'; role: string; person: string }
export const NOBODY: ChosenOwner = { to: 'role', role: '', person: '' }
export const isChosenOwner = (kept: unknown): kept is ChosenOwner => isTyped(kept) && (kept.to === 'role' || kept.to === 'person') && isText(kept.role) && isText(kept.person)

/** `role:finance-lead` or `person:mia@acme.test`. `missing`: nothing was typed or chosen. `wrong`: this is no name of a role. */
export function ownerOf({ to, role, person }: ChosenOwner): { owner: string } | 'missing' | 'wrong' {
  if (to === 'person') return person === '' ? 'missing' : { owner: `person:${person}` }
  const name = role.trim().replace(/^role:/, '')
  if (name === '') return 'missing'
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) ? { owner: `role:${name}` } : 'wrong'
}

export interface OwnerChoiceProps {
  legend: string
  value: ChosenOwner
  onChange(value: ChosenOwner): void
  problem: string | null
  client: StudioClient
  orgId: string
  /** Roles that other entries of this map belong to. */
  roles: readonly string[]
  /** Who has it already, and so cannot get it. */
  except?: string | null
  busy: boolean
  first?: RefObject<HTMLInputElement>
}

export function OwnerChoice({ legend, value, onChange, problem, client, orgId, roles, except = null, busy, first }: OwnerChoiceProps) {
  const { t } = useTranslation()
  const id = useId()
  const people = useApprovers(client, orgId)
  const { to, role, person } = value
  return (
    <>
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className={LABEL}>{legend}</legend>
        {(['role', 'person'] as const).map((one) => (
          <label key={one} className="flex items-center gap-2 text-label">
            <input ref={one === 'role' ? first : undefined} type="radio" name={`${id}-to`} checked={to === one} disabled={busy} onChange={() => onChange({ ...value, to: one })} className="size-4 accent-[var(--accent-solid)]" />
            {t(one === 'role' ? 'studio.map.give.role' : 'studio.map.give.person')}
          </label>
        ))}
      </fieldset>
      {to === 'role' ? (
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-role`} className={LABEL}>{t('studio.map.give.roleName')}</label>
          <input id={`${id}-role`} dir="ltr" autoComplete="off" list={`${id}-roles`} value={role} disabled={busy} aria-invalid={problem !== null || undefined} aria-describedby={`${id}-role-hint${problem ? ` ${id}-problem` : ''}`} onChange={(event) => onChange({ ...value, role: event.target.value })} className={`${FIELD} h-9 w-full max-w-96`} />
          <datalist id={`${id}-roles`}>{roles.filter((name) => name !== except).map((name) => <option key={name} value={name.replace(/^role:/, '')} />)}</datalist>
          <p id={`${id}-role-hint`} className="text-label-sm text-secondary">{t('studio.map.give.roleHint')}</p>
        </div>
      ) : people === 'failed' ? (
        <Notice>{t('studio.map.give.peopleFailed')}</Notice>
      ) : (
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-person`} className={LABEL}>{t('studio.map.give.personName')}</label>
          <select id={`${id}-person`} value={person} disabled={busy || people === null} aria-invalid={problem !== null || undefined} aria-describedby={problem ? `${id}-problem` : undefined} onChange={(event) => onChange({ ...value, person: event.target.value })} className={`${FIELD} h-9 w-full max-w-96`}>
            <option value="">{people === null ? t('studio.map.loading') : t('studio.map.give.choose')}</option>
            {people?.filter(({ email }) => `person:${email}` !== except).map(({ email, name }) => <option key={email} value={email}>{name ? t('studio.map.give.personOption', { name, email }) : email}</option>)}
          </select>
        </div>
      )}
      {problem && <p id={`${id}-problem`} role="alert" className="text-label-sm text-destructive">{problem}</p>}
    </>
  )
}
