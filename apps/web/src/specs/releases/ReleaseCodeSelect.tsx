/**
 * RPO-10: the choice between the code as it is now and the code of one of the project's releases. A release chosen before
 * that is no longer offered (deleted, or it names no code now) keeps its place in the list, so the choice stays readable.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { Release } from '@nexgile/platform-client'
import { SPECS_FIELD } from '../components/SpecsScreen'

export interface ReleaseCodeSelectProps {
  label: string
  /** The words of the first choice: the code as it is now. */
  today: string
  value: string | null
  releases: ReadonlyArray<Pick<Release, 'id' | 'name' | 'repositories'>>
  /** The chosen release when `releases` may not have it. */
  chosen?: { id: string; name: string } | null
  /** A choice is being stored. The field stays usable, so that a keyboard keeps its place in it; `onChange` leaves out what comes meanwhile. */
  busy?: boolean
  describedBy?: string
  onChange(releaseId: string | null): void
}

export function ReleaseCodeSelect({ label, today, value, releases, chosen = null, busy = false, describedBy, onChange }: ReleaseCodeSelectProps) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-label-sm text-foreground/70">{label}</label>
      <select id={id} className={`${SPECS_FIELD} py-1.5 wrap-anywhere`} value={value ?? ''} aria-busy={busy || undefined} aria-describedby={describedBy} onChange={(event) => onChange(event.target.value || null)} data-release-code-select={value ?? ''}>
        <option value="">{today}</option>
        {chosen && !releases.some((r) => r.id === chosen.id) && <option value={chosen.id}>{chosen.name}</option>}
        {releases.map((r) => (
          <option key={r.id} value={r.id}>{t('specs.releases.code.option', { name: r.name, refs: [...new Set(r.repositories.map((g) => g.ref))].join(', ') })}</option>
        ))}
      </select>
    </div>
  )
}
